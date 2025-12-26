# Privacy-Preserving Multimodal Mental Health Support System

A privacy-first, AI-powered mental health support platform built with Node.js, React, and Firebase.

## Quick Start

### Prerequisites

- Node.js 18+ 
- npm or yarn
- Firebase account with Firestore, Auth, and Storage enabled
- Google Cloud account (for NLP, Speech-to-Text, Video Intelligence APIs)
- OpenAI API key

### Environment Variables

Create `.env` files in both backend and frontend directories:

**Backend (.env)**
```
PORT=5000
NODE_ENV=development

# Firebase
FIREBASE_PROJECT_ID=your-project-id
FIREBASE_PRIVATE_KEY=your-private-key
FIREBASE_CLIENT_EMAIL=your-client-email

# Google Cloud APIs
GOOGLE_APPLICATION_CREDENTIALS=path/to/service-account.json

# OpenAI
OPENAI_API_KEY=your-openai-api-key

# JWT
JWT_SECRET=your-jwt-secret
JWT_EXPIRES_IN=7d

# Encryption
ENCRYPTION_KEY=your-32-character-encryption-key
```

**Frontend (.env)**
```
REACT_APP_API_URL=http://localhost:5000/api
REACT_APP_FIREBASE_API_KEY=your-api-key
REACT_APP_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
REACT_APP_FIREBASE_PROJECT_ID=your-project-id
REACT_APP_FIREBASE_STORAGE_BUCKET=your-project.appspot.com
REACT_APP_FIREBASE_MESSAGING_SENDER_ID=your-sender-id
REACT_APP_FIREBASE_APP_ID=your-app-id
```

### Installation

```bash
# Install backend dependencies
cd backend
npm install

# Install frontend dependencies
cd ../frontend
npm install
```

### Running the Application

```bash
# Start backend server
cd backend
npm run dev

# In another terminal, start frontend
cd frontend
npm start
```

The backend will run on `http://localhost:5000` and frontend on `http://localhost:3000`.

## Project Structure

```
mental-health-system/
├── backend/
│   ├── config/         # Firebase and API configurations
│   ├── middleware/     # Auth, encryption, validation
│   ├── services/       # Analysis engines (text, voice, video, risk)
│   ├── routes/         # API endpoints
│   ├── models/         # Data schemas
│   ├── utils/          # Helper functions
│   └── server.js       # Express app entry point
├── frontend/
│   ├── public/
│   └── src/
│       ├── components/ # React components
│       ├── pages/      # Page components
│       ├── services/   # API services
│       ├── context/    # React context providers
│       └── App.js
├── PROJECT.md          # Full project specification
└── README.md           # This file
```

## Features

- **Multimodal Sessions**: Text, audio, and video support
- **AI-Powered Analysis**: Sentiment, voice patterns, facial expressions
- **Risk Scoring Engine**: Fusion of multiple signals over time
- **5-Tier Escalation**: From in-app support to emergency services
- **Privacy Controls**: User-controlled consent and data deletion
- **Human Oversight**: Reviewer dashboard for escalation approval
- **30-40 Day Retention**: Session data auto-deleted after assessment period

## API Documentation

See `/backend/routes/` for detailed API endpoint documentation.

## License

MIT License - See LICENSE file for details.

## Disclaimer

This system is designed to support mental health but is NOT a replacement for professional mental health services. Always consult qualified mental health professionals for diagnosis and treatment.
