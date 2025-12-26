# Privacy-Preserving Multimodal Mental Health Support System

---

## 1. Project Overview

This project is a **privacy-first, AI-powered mental health support system** designed to identify emotional distress and suicide risk **without violating user autonomy, dignity, or trust**. The system addresses a critical real-world issue: many individuals experiencing severe emotional pain deliberately hide their feelings due to shame, fear of judgment, or fear of parental/social consequences—yet still need timely support.

Unlike traditional monitoring or alert-based systems, this platform is built around **explicit user consent, conservative multimodal detection, and human-in-the-loop verification**. The system intervenes quietly and ethically, escalating only when multiple indicators suggest imminent danger and after human confirmation.

The goal is not to diagnose or label users, but to **support, stabilize, and save lives while respecting privacy**.

---

## 2. Core Principles

* **User autonomy first** – users control what is monitored, stored, and escalated
* **Privacy by design** – minimal data retention, encryption, and transparency
* **Conservative risk detection** – no single-signal alerts
* **Human oversight** – AI never escalates alone
* **Non-judgmental support** – empathetic language, no labels

---

## 3. System Capabilities (Full Functional Scope)

### 3.1 Multimodal Input Support

The system supports three session modes:

* **Text-only sessions** (chat-based)
* **Audio sessions** (voice conversation)
* **Video sessions** (optional, privacy-controlled)

Users can freely choose or switch modes based on comfort level.

---

### 3.2 Multimodal Emotion & Risk Detection

The platform combines **multiple independent signals over time** to assess emotional risk.

#### A. Text Analysis

* Sentiment analysis (hopelessness, negativity trends)
* Detection of suicidal ideation keywords and phrases
* Conversational context analysis using LLMs

#### B. Voice Analysis

* Pitch variation and monotone detection
* Speech rate (slowed or agitated speech)
* Long pauses and silence patterns
* Energy level and tremor detection
* Crying, sobbing, or breath instability indicators

#### C. Facial & Visual Analysis (Optional)

* Facial expression recognition (sadness, distress, agitation)
* Tear/eye-watering indicators
* Blink rate and gaze aversion
* Head pose and micro-expression cues

> Raw audio/video is stored for **30-40 days** for risk assessment and then auto-deleted. Only extracted numeric features are retained long-term per consent.

---

### 3.3 Feature Fusion & Risk Scoring Engine

All extracted signals are passed to a **multimodal fusion model** that produces:

* Overall risk score (0–1)
* Confidence level
* Contributing factors (explainable features)

**Escalation rules:**

* Requires **2+ independent signals**
* Requires **persistence over time** (e.g., 48–72 hours or trend over sessions)
* Immediate escalation only for explicit imminent self-harm intent

Explainability data (e.g., top contributing signals) is generated for human reviewers.

---

## 4. Conversational Support & Voice Response

### 4.1 AI Conversational Agent

The system provides:

* Empathetic responses
* Active listening prompts
* Grounding exercises
* Gentle safety check questions

Example prompts:

* "I'm here with you. Do you feel safe right now?"
* "Let's slow things down together. Try breathing with me."

### 4.2 Voice Output (TTS)

* All responses can be delivered via **text and voice (TTS)**
* Supports on-device or cloud-based TTS
* Audio responses are ephemeral unless explicitly saved by the user

---

## 5. Consent & User Controls

During onboarding and at any time later, users can:

* Choose which modalities are analyzed (text / voice / video)
* Enable or disable passive monitoring
* Define escalation preferences
* Select trusted contacts (friend, sibling, counselor, NGO)
* Explicitly opt out of parent notification

All consent settings are encrypted and auditable.

---

## 6. Tiered Escalation Protocol (Ethical & Safe)

Escalation follows a **strict multi-step flow**:

### Tier 1: In-App Support

* Grounding exercises
* Coping strategies
* Resource suggestions

### Tier 2: Gentle Safety Check

* Direct question: "Are you safe right now?"
* User response determines next step

### Tier 3: Human-in-the-Loop Review

* Trained human reviewer sees anonymized summary:

  * risk score & confidence
  * key contributing signals
  * recent session summaries
* Reviewer approves or rejects escalation

### Tier 4: Trusted Contact Notification

* Minimal, factual message
* No transcripts, no diagnosis
* Example:

  > "You were listed as a trusted contact by someone who may need support. Please consider checking on them or contacting a counselor."

### Tier 5: Emergency Services (Last Resort)

* Used only for confirmed imminent danger
* Triggered after human approval or legal obligation

---

## 7. Privacy, Security & Data Handling

* End-to-end encryption (in transit & at rest)
* **30-40 day retention** of session data for risk assessment
* Auto-deletion after retention period
* Numeric feature-only retention where possible (long-term)
* Full audit logs for human access
* User-controlled data deletion

---

## 8. Human Reviewer Dashboard

Human reviewers are provided with:

* Risk score & trend timeline
* Key phrases or signals (redacted)
* Explainability summary (why flagged)
* Previous session risk trajectory

No raw audio/video is shown unless strictly necessary and consented.

---

## 9. Additional Features

### 9.1 Risk Transparency Timeline

* Visual timeline showing mood/risk trends
* Helps users understand patterns and regain control

### 9.2 Anonymous / Pseudonymous Mode

* Allows use without real identity
* Still enables full in-app support

### 9.3 University & NGO Integration Mode

* Escalation routed to campus counselors or NGOs
* Ideal for students and vulnerable groups

### 9.4 SOS Manual Trigger

* One-tap button to call a trusted contact or hotline

### 9.5 Explainable Feedback for Users

* High-level, non-technical explanations
* Example: "We noticed you've been quieter and sounded distressed recently."

---

## 10. Technology Stack

* **Backend**: Node.js with Express
* **Frontend**: React.js
* **Database**: Firebase (Firestore, Auth, Storage)
* **External APIs**:
  * Google Cloud Natural Language API (text sentiment)
  * Google Cloud Speech-to-Text (voice transcription)
  * Google Cloud Video Intelligence (video analysis)
  * OpenAI GPT-4 (conversational AI)
* **Security**: AES-256 encryption, JWT authentication

---

## 11. Intended Impact

This system is designed to reach people who may never openly ask for help, offering quiet support while preserving dignity. By combining multimodal AI with ethical safeguards and human oversight, the platform demonstrates how technology can **save lives without surveillance or coercion**.

---

## 12. Data Retention Policy

| Data Type | Retention Period | After Expiry |
|-----------|-----------------|--------------|
| Text messages | 30-40 days | Auto-deleted |
| Audio recordings | 30-40 days | Auto-deleted |
| Video recordings | 30-40 days | Auto-deleted |
| Extracted features | Indefinite (with consent) | User can delete |
| Risk scores | Indefinite (with consent) | User can delete |
| User profile | Until account deletion | User can delete |

---
