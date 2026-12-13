"""Face enrolment and verification (server side).

How it works
------------
* Detection + recognition use dlib (prebuilt `dlib-bin` wheel) with its pretrained
  face models. Each face becomes a 128-number embedding.
* Only embeddings are stored (JSON in SQLite). Camera images are processed in
  memory and are never written to disk.
* Verification = (1) every usable frame must contain exactly one face that
  matches the enrolled embeddings, and (2) a random head-turn challenge must be
  completed (a face looking straight, then turned in the requested direction).
  This blocks a *still photo* held up to the camera. It is NOT protection
  against video replay, 3-D masks or deepfakes. See README "Face security".
"""
import base64
import io
import json
import secrets
import time

try:  # The app still runs (with face features disabled) if the libraries are missing.
    import dlib                       # from the prebuilt `dlib-bin` wheel (no compiler needed)
    import numpy as np
    import face_recognition_models as _models   # only supplies the pretrained model files
    from PIL import Image
    _detector = dlib.get_frontal_face_detector()
    _pose68 = dlib.shape_predictor(_models.pose_predictor_model_location())
    _pose5 = dlib.shape_predictor(_models.pose_predictor_five_point_model_location())
    _embedder = dlib.face_recognition_model_v1(_models.face_recognition_model_location())
    FACE_AVAILABLE = True
except Exception:  # pragma: no cover - depends on the local install
    FACE_AVAILABLE = False

# ---- tunable settings -------------------------------------------------------
MATCH_THRESHOLD = 0.50        # lower = stricter (library default is 0.60)
ENROLL_MIN_FRAMES = 4         # usable frames needed to enrol
ENROLL_MAX_FRAMES = 8
ENROLL_CONSISTENCY = 0.45     # enrolment frames must agree with each other
VERIFY_MIN_USABLE = 3         # usable frames needed to verify
FRONT_RANGE = (0.38, 0.62)    # nose position ratio that counts as "facing front"
TURN_DELTA = 0.09             # how far the nose must move for a "turn"
CHALLENGE_TTL = 90            # seconds a challenge stays valid
MAX_IMAGE_SIDE = 480          # frames are shrunk to this size before analysis
MAX_FRAMES_PER_REQUEST = 12


class FaceError(Exception):
    """A user-presentable problem (no face, several faces, mismatch...)."""


def new_challenge():
    return {"nonce": secrets.token_hex(8),
            "direction": secrets.choice(["left", "right"]),
            "issued": time.time()}


def decode_frame(data_url):
    if not isinstance(data_url, str) or "," not in data_url:
        raise FaceError("Invalid image data.")
    header, payload = data_url.split(",", 1)
    if not header.startswith("data:image/"):
        raise FaceError("Invalid image data.")
    try:
        raw = base64.b64decode(payload, validate=True)
        img = Image.open(io.BytesIO(raw)).convert("RGB")
    except Exception:
        raise FaceError("Could not read the camera image.")
    if max(img.size) > MAX_IMAGE_SIDE:
        img.thumbnail((MAX_IMAGE_SIDE, MAX_IMAGE_SIDE))
    return np.ascontiguousarray(np.array(img))


def analyse_frame(data_url):
    """Return dict(status, encoding, ratio). status: ok | none | multiple."""
    arr = decode_frame(data_url)
    rects = _detector(arr, 1)
    if len(rects) == 0:
        return {"status": "none"}
    if len(rects) > 1:
        return {"status": "multiple"}
    rect = rects[0]
    encoding = np.array(_embedder.compute_face_descriptor(arr, _pose5(arr, rect), 1))
    return {"status": "ok", "encoding": encoding, "ratio": pose_ratio(_pose68(arr, rect))}


def pose_ratio(shape):
    """Horizontal nose position across the jaw line: ~0.5 = facing the camera.

    Uses the 68-point landmarks (0 and 16 = jaw ends, 31-35 = nose tip).
    The camera frame is NOT mirrored, so when the user turns to THEIR right the
    nose moves towards the image's left (ratio falls), and vice-versa.
    """
    left_edge, right_edge = shape.part(0).x, shape.part(16).x
    width = max(right_edge - left_edge, 1)
    nose_x = sum(shape.part(i).x for i in range(31, 36)) / 5.0
    return (nose_x - left_edge) / width


def _distance(known, candidate):
    """Smallest Euclidean distance between a candidate and the enrolled embeddings."""
    return float(min(np.linalg.norm(k - candidate) for k in known))


def enroll(frames):
    """Build the stored template (list of embeddings) from camera frames."""
    if not FACE_AVAILABLE:
        raise FaceError("Face library is not installed on the server.")
    if len(frames) < ENROLL_MIN_FRAMES:
        raise FaceError("Not enough frames captured. Please try again.")
    encodings = []
    for frame in frames[:ENROLL_MAX_FRAMES]:
        info = analyse_frame(frame)
        if info["status"] == "ok":
            encodings.append(info["encoding"])
    if len(encodings) < ENROLL_MIN_FRAMES:
        raise FaceError("I could not see exactly one clear face in enough frames. "
                        "Use good light, face the camera, and make sure you are alone in the shot.")
    centre = np.mean(encodings, axis=0)
    spread = max(float(np.linalg.norm(e - centre)) for e in encodings)
    if spread > ENROLL_CONSISTENCY:
        raise FaceError("The captured frames did not look like the same person. Please retry.")
    return json.dumps([e.round(6).tolist() for e in encodings])


def verify(template_json, frames, challenge):
    """Return (ok, message). Raises FaceError for unusable input."""
    if not FACE_AVAILABLE:
        raise FaceError("Face library is not installed on the server.")
    if not frames:
        raise FaceError("No camera frames received.")
    known = [np.array(v) for v in json.loads(template_json)]
    usable = []
    for frame in frames[:MAX_FRAMES_PER_REQUEST]:
        info = analyse_frame(frame)
        if info["status"] == "multiple":
            return False, "More than one face was visible. Only the account holder should be in view."
        if info["status"] == "ok":
            usable.append(info)
    if len(usable) < VERIFY_MIN_USABLE:
        return False, "Your face was not clearly visible in enough frames. Try again with better light."
    # Identity: every usable frame must match the enrolled person.
    for info in usable:
        if _distance(known, info["encoding"]) > MATCH_THRESHOLD:
            return False, "Face did not match the enrolled account holder."
    # Liveness: a front-facing frame followed by a frame turned the requested way.
    ratios = [i["ratio"] for i in usable]
    front_idx = [k for k, r in enumerate(ratios) if FRONT_RANGE[0] <= r <= FRONT_RANGE[1]]
    if not front_idx:
        return False, "Please look straight at the camera first."
    base = sum(ratios[k] for k in front_idx) / len(front_idx)
    first_front = front_idx[0]
    sign = -1 if challenge["direction"] == "right" else 1  # user's right -> ratio falls
    turned = [k for k, r in enumerate(ratios)
              if k > first_front and sign * (r - base) >= TURN_DELTA]
    if not turned:
        return False, f"Head-turn check failed. Turn your head to YOUR {challenge['direction']} when asked."
    return True, "Face verified."
