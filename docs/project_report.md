# SMART VOICE-BASED BANKING SYSTEM USING AI AND VOICE RECOGNITION

## Abstract
The Smart Voice-Based Banking System is an educational web application that demonstrates how speech interfaces can improve access to common banking workflows. The application combines a Flask backend, SQLite database, responsive web interface, browser-based speech recognition and synthesis, simulated account operations, transaction history, simple explainable alert rules, administrator monitoring, and PDF statement generation. The project emphasizes usability, modular architecture, password hashing, session-based authentication, input validation, and audit records. All financial operations are simulated and no real bank or payment network is connected.

## 1. Introduction
Digital banking offers convenience, but traditional interfaces may be difficult for some users to navigate. A voice interface can provide an alternative way to request account information and navigate common workflows. This project demonstrates a voice-first interface while retaining conventional buttons and forms as fallbacks.

## 2. Problem Statement
Users may need a simple interface to access account summaries, review transaction history, and navigate banking operations. The project explores voice-assisted navigation and transaction simulation in a controlled educational environment.

## 3. Objectives
- Build a responsive banking dashboard.
- Support selected voice commands and spoken responses.
- Provide registration, login, and session management.
- Simulate deposits, withdrawals, and transfers.
- Store transactions and audit events in SQLite.
- Demonstrate explainable high-value transaction alerts.
- Generate a PDF statement.
- Provide an administrator overview and test cases.

## 4. Existing and Proposed System
A conventional banking interface relies mainly on menus, forms, and manual navigation. The proposed educational system adds browser voice recognition for a limited set of commands, with visible text feedback and button-based alternatives. It is not intended to replace a real bank application.

## 5. System Requirements
Software: Python 3.10+, Flask, SQLite, ReportLab, a modern browser, and an editor such as VS Code. Hardware: a standard computer and optional microphone. Chrome or Edge is recommended for browser speech recognition.

## 6. System Design
The application has presentation, route/controller, service, and database layers. Routes enforce login and administrator access. Services handle account operations, transfer validation, alert rules, and PDF creation. SQLite persists users, accounts, transactions, and audit records.

## 7. Modules
### 7.1 Authentication
Users register with a name, email, and password. Passwords are stored as hashes. Login creates a session and logout clears it.
### 7.2 Voice Assistant
The browser Web Speech API converts speech into text. The command handler matches a small set of supported phrases and navigates to relevant pages or reads a balance.
### 7.3 Account Management
Each registered user receives a demo account and an initial simulated balance.
### 7.4 Transaction Simulation
Deposits, withdrawals, and transfers update demo balances and create transaction records. Input validation prevents invalid amounts and overdrafts.
### 7.5 Alert Rules
A transparent rule-based detector flags selected high-value operations. This is an illustrative rule system, not a trained machine-learning model.
### 7.6 PDF Statement
The statement module creates a PDF containing account metadata and recent transactions. The PDF is explicitly labelled as a demo document.
### 7.7 Administrator Dashboard
The admin view shows users, transaction counts, flagged records, and recent simulated activity.
### 7.8 Face Authentication
Customers can enrol their face (with explicit consent). The server converts each camera frame into a 128-dimensional embedding using a pretrained dlib model (via the `face_recognition` package) and stores only the embeddings. At login and for debits of ₹5,000 or more, a live check compares the camera frames with the enrolled embeddings (distance threshold 0.50) and issues a random, one-time head-turn challenge as a basic liveness test against still-photo spoofing. Failed attempts are limited and logged. The module does not defend against video replay, masks or deepfakes and is not certified biometric authentication.
### 7.9 Audit Logs
Operations create basic audit records for educational monitoring.

## 8. Database Design
The users table stores identity and password hashes. The accounts table stores a one-to-one demo account and balance. The transactions table stores operation details and alert status. The audit_logs table stores a lightweight record of actions. Foreign keys connect records to users.

## 9. Security Considerations
The project uses password hashing, parameterized SQL queries, session checks, CSRF tokens, login lockout, administrator route protection, amount validation, face verification with a liveness challenge, and an OTP checkpoint. It does not implement a real OTP provider, certified anti-spoofing, distributed rate limiting, bank-grade ledgering, or regulated payment integrations. Those are necessary before any real-world deployment.

## 10. Testing
The 34 automated tests cover page access, registration/login, CSRF rejection, login lockout, OTP-gated deposits/withdrawals/recharge/transfers, fraud holds, PDF statements, admin access, face enrolment (consent, no-face rejection, embeddings-only storage), face-gated login, liveness decisions (turn left/right, wrong direction, no movement), wrong-person rejection, one-time challenges, face-gated large payments, and face data deletion. Manual test cases cover deposits, withdrawals, transfers, PDF statements, voice commands, and administrator access. Screenshots should be captured from the running application for the final report.

## 11. Result and Discussion
The application demonstrates the core flow of a voice-assisted banking interface using simulated data. The interface provides conventional navigation alongside voice commands, reducing dependency on a single interaction method. Browser support and microphone permissions can affect voice input reliability, so fallback controls remain available.

## 12. Conclusion
The Smart Voice-Based Banking System demonstrates the integration of a browser voice interface with a Python web application and relational database. The project combines core banking simulations, activity records, a simple alert engine, and PDF reporting. It provides a foundation for further study in accessibility, secure web development, and conversational interfaces.

## Future Enhancements
Possible improvements include certified anti-spoofing (video/deepfake resistant liveness),  multilingual speech recognition, stronger transaction authorization, trained anomaly detection using carefully prepared datasets, accessibility testing, CSRF protection, rate limiting, and a reviewed deployment architecture.

## References
1. Flask Documentation, https://flask.palletsprojects.com/
2. Python Documentation, https://docs.python.org/3/
3. SQLite Documentation, https://www.sqlite.org/docs.html
4. MDN Web Docs, Web Speech API, https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API
5. ReportLab Documentation, https://docs.reportlab.com/
