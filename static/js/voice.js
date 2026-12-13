/* Voice Assistant page: the orb/transcript UI on top of the global Voice Guide (voice_guide.js).
   All command handling lives in one place (SVBVoice.route), so this page and every other page
   understand exactly the same English / Tamil / Tanglish / Hindi commands. */
(() => {
  const startButton = document.getElementById('startListening');
  const V = window.SVBVoice;
  if (!startButton || !V) return;
  const stopButton = document.getElementById('stopListening');
  const state = document.getElementById('voiceState');
  const transcript = document.getElementById('voiceTranscript');
  const notice = document.getElementById('voiceNotice');
  const orb = document.getElementById('voiceOrb');
  const languageSelect = document.getElementById('voiceLanguage');
  const READY = { 'en-IN': 'Ready when you are', 'ta-IN': 'தயார்', 'en-IN-tanglish': 'Ready', 'hi-IN': 'तैयार' };
  const LISTENING = { 'en-IN': 'Listening… speak now', 'ta-IN': 'கேட்கிறேன்… இப்போது பேசுங்கள்', 'en-IN-tanglish': 'Kekkuren… ippo pesunga', 'hi-IN': 'सुन रही हूँ… अब बोलिए' };

  if (languageSelect) {
    languageSelect.value = V.getLang();
    languageSelect.addEventListener('change', () => V.setLang(languageSelect.value));
  }
  V.onChange(s => {
    const code = V.getLang();
    orb?.classList.toggle('listening', !!s.listening);
    if (state) state.textContent = s.listening ? LISTENING[code] : (s.caption && s.caption.length < 140 ? s.caption : READY[code]);
    if (transcript && s.caption) transcript.textContent = s.caption;
  });
  if (!(window.SpeechRecognition || window.webkitSpeechRecognition) && notice) {
    notice.textContent = 'Voice recognition is not supported in this browser. Please use Chrome or Edge. The command buttons below still work.';
  }
  startButton.addEventListener('click', () => V.talk());
  stopButton?.addEventListener('click', () => V.stopTalking());
  document.querySelectorAll('[data-command]').forEach(btn => btn.addEventListener('click', () => V.route(btn.dataset.command)));
})();
