const admin = require('firebase-admin');
require('dotenv').config();

// Initialize Firebase Admin SDK
const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_PATH 
  ? require(process.env.FIREBASE_SERVICE_ACCOUNT_PATH)
  : {
      projectId: process.env.FIREBASE_PROJECT_ID,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    };

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
  });
}

const db = admin.firestore();
const auth = admin.auth();
const storage = admin.storage();

// Collection references
const collections = {
  users: db.collection('users'),
  sessions: db.collection('sessions'),
  messages: db.collection('messages'),
  riskScores: db.collection('riskScores'),
  escalations: db.collection('escalations'),
  trustedContacts: db.collection('trustedContacts'),
  auditLogs: db.collection('auditLogs'),
  mediaFeatures: db.collection('mediaFeatures'),
  reviewerQueue: db.collection('reviewerQueue'),
};

// Data retention settings (in days)
const RETENTION_DAYS = {
  messages: 35, // 30-40 days, using 35 as middle ground
  audioRecordings: 35,
  videoRecordings: 35,
  extractedFeatures: null, // Indefinite with consent
  riskScores: null, // Indefinite with consent
};

module.exports = {
  admin,
  db,
  auth,
  storage,
  collections,
  RETENTION_DAYS,
};
