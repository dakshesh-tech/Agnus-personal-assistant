# AGNUS 🖤
### Your Personal AI Companion

**Understand yourself. Reflect on your experiences. Become better every day.**

AGNUS is a personalized AI companion designed to help you navigate relationships, understand emotions, build discipline, develop positive habits, and overcome destructive behaviours.

Unlike traditional AI chatbots, Agnus is designed for continuous personal interaction. It learns relevant context about you, remembers important information, and automatically transforms your daily conversations into meaningful journal entries.

The goal is simple: create a personal record of your thoughts, experiences, emotions, and growth over time.

---

## ✨ Features

### 💬 Personal AI Companion
- Natural, context-aware conversations powered by Google Gemini.
- Guidance on relationships, emotional well-being, motivation, discipline, and personal development.
- Honest, empathetic, and thoughtful responses.
- Persistent conversational context.

### 🧠 Long-Term Memory
- Remembers important personal information.
- Understands your goals and preferences.
- Identifies recurring behavioural patterns.
- Maintains relevant context across conversations.

### 📖 Automatic Daily Journaling
- Automatically generates a journal at the end of each day.
- Analyses emotional experiences and significant thoughts.
- Identifies lessons, realisations, and personal improvements.
- Tracks progress towards building or breaking habits.
- Preserves completed journals without continuously modifying them.

### 📅 Interactive Calendar
- Browse journals by date.
- Navigate between months and years.
- Identify days with recorded conversations and completed journals.
- Read previous entries through a distraction-free interface.

### 🔐 Secure Authentication & Cloud Storage
- Google Sign-In through Firebase Authentication.
- Persistent cloud storage using Firestore.
- User-specific data isolation.
- Secure backend AI integration.

### 📱 Progressive Web App
- Installable on Android devices.
- Responsive desktop and mobile interfaces.
- Minimalist, distraction-free experience.

---

## 🛠️ Tech Stack

| Component | Technology |
|---|---|
| Frontend | React + TypeScript |
| Styling | Tailwind CSS |
| Icons | Lucide React |
| AI | Google Gemini API |
| Authentication | Firebase Authentication |
| Database | Cloud Firestore |
| Backend | Node.js |
| Server | Express |
| Scheduled Tasks | Firebase Cloud Functions + Cloud Scheduler |
| Application Type | Progressive Web App |

---

## 🧠 How Agnus Works

The application revolves around three primary interfaces.

**1. Chat**

Talk to Agnus throughout the day. Share experiences, thoughts, problems, achievements, and anything else on your mind.

**2. Calendar**

At the end of each day, Agnus analyses the day's conversations and generates a structured personal journal.

**3. Settings**

Manage personalisation, AI configuration, saved memories, account preferences, and other application settings.

### Daily Journal Workflow

```text
Daily Conversations
        |
        v
Messages Saved to Firestore
        |
        v
Midnight Scheduler
        |
        v
Retrieve Previous Day's Messages
        |
        v
Gemini AI Analysis
        |
        v
Generate Personal Journal
        |
        v
Save Completed Journal
        |
        v
Accessible Through Calendar
```

Journals are generated independently of the frontend, meaning the application does not need to remain open at midnight.

---

## 🤖 AI Architecture

Agnus uses Google's Gemini API for:

- Conversational responses.
- Daily journal generation.
- Personal memory extraction.

The application prioritises `gemini-3.5-flash-lite` and implements an approved-model allowlist to prevent unintended paid-model usage.

Additional safeguards include:

- Request throttling.
- Concurrent request management.
- API usage monitoring.
- Duplicate request prevention.
- Exponential backoff for transient failures.
- Graceful handling of quota exhaustion.
- No automatic paid-model fallback.

**Note:** Free-tier availability and quotas are subject to Google's policies and may change.

---

## 🔒 Security & Reliability

Agnus incorporates:

- Firebase authentication verification.
- Verified-email enforcement.
- User-specific Firestore access rules.
- Server-side API key protection.
- Atomic database transactions.
- Journal generation locks.
- Duplicate journal prevention.
- API request deduplication.
- Rate limiting and concurrency controls.

The backend has been tested with simulated concurrent users, including a 10-user concurrency scenario.

---

## 🚀 Getting Started

### Prerequisites

- Node.js
- npm
- Firebase project
- Google Gemini API key

### 1. Clone the repository

```bash
git clone YOUR_REPOSITORY_URL
cd agnus
```

### 2. Install dependencies

```bash
npm install
```

Install Firebase Functions dependencies separately if required:

```bash
cd functions
npm install
cd ..
```

### 3. Configure environment variables

Create a `.env` file using `.env.example` as a reference.

Configure the required Firebase credentials and server-side Gemini API key.

Never commit `.env` files or secret API keys to GitHub.

### 4. Configure Firebase

Enable:

- Firebase Authentication.
- Google Sign-In provider.
- Cloud Firestore.
- Firebase Cloud Functions.
- Cloud Scheduler, if using automated journal generation.

Deploy Firestore rules and indexes:

```bash
firebase deploy --only firestore:rules,firestore:indexes
```

Configure the required Gemini API secret securely before deploying backend functions.

### 5. Start development server

```bash
npm run dev
```

### 6. Build for production

```bash
npm run build
```

---

## 🧪 Testing

The project includes automated gateway tests covering:

- Free-tier model restrictions.
- Concurrent user requests.
- Request deduplication.
- Per-user rate limiting.
- API quota exhaustion.
- Transient API failures.
- Graceful shutdown.
- Journal generation locking and recovery.

Run the gateway tests:

```bash
npx tsx scripts/test-gateway.ts
```

Run TypeScript checks:

```bash
npx tsc --noEmit
```

---

## 🎯 Vision

AGNUS is more than a chatbot.

It is an attempt to create a personal space where everyday conversations become meaningful reflections.

Over time, it should help users recognise emotional patterns, understand their decisions, acknowledge their progress, and learn from their experiences.

Every day becomes a memory. Every memory becomes an opportunity to grow.

**Your thoughts. Your experiences. Your evolution.**

---

## ⚠️ Disclaimer

AGNUS is an AI-powered personal companion, not a substitute for licensed mental health professionals, therapists, or medical treatment.

AI-generated reflections and suggestions may occasionally be inaccurate. Users should exercise their own judgement when making important personal decisions.

---

## 👨‍💻 Developer

Developed as a personal AI project exploring conversational AI, persistent memory, behavioural reflection, and automated journaling.

**Built with curiosity, AI, and the ambition to make personal growth more intentional.**

---

<p align="center">
  <b>AGNUS — A companion for becoming.</b>
</p>
