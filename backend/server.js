const express = require('express');
const http = require('http');
const cors = require('cors');
const helmet = require('helmet');
const { Server } = require('socket.io');
const cron = require('node-cron');
require('dotenv').config();

// Import routes
const authRoutes = require('./routes/auth');
const sessionRoutes = require('./routes/sessions');
const settingsRoutes = require('./routes/settings');
const reviewerRoutes = require('./routes/reviewer');

// Import config
const { db, collections, RETENTION_DAYS } = require('./config/firebase');

const app = express();
const server = http.createServer(app);

// Socket.IO for real-time sessions
const io = new Server(server, {
    cors: {
        origin: process.env.FRONTEND_URL || 'http://localhost:3000',
        methods: ['GET', 'POST'],
    },
});

// Security middleware
app.use(helmet());
app.use(cors({
    origin: process.env.FRONTEND_URL || 'http://localhost:3000',
    credentials: true,
}));

// Body parsing
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Request logging (development)
if (process.env.NODE_ENV === 'development') {
    app.use((req, res, next) => {
        console.log(`${new Date().toISOString()} ${req.method} ${req.path}`);
        next();
    });
}

// Health check
app.get('/health', (req, res) => {
    res.json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        version: '1.0.0',
    });
});

// API routes
app.use('/api/auth', authRoutes);
app.use('/api/sessions', sessionRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/reviewer', reviewerRoutes);

// SOS endpoint (quick access)
app.post('/api/sos', async (req, res) => {
    try {
        const resources = {
            crisis: [
                { name: 'National Suicide Prevention Lifeline', contact: '988', type: 'phone' },
                { name: 'Crisis Text Line', contact: 'Text HOME to 741741', type: 'text' },
                { name: 'International Association for Suicide Prevention', contact: 'https://www.iasp.info/resources/Crisis_Centres/', type: 'web' },
            ],
            message: "You're not alone. Help is available right now. Please reach out to one of these resources.",
        };

        res.json({ success: true, data: resources });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Failed to get SOS resources' });
    }
});

// Socket.IO connection handling
io.on('connection', (socket) => {
    console.log('Client connected:', socket.id);

    // Join session room
    socket.on('join-session', (sessionId) => {
        socket.join(sessionId);
        console.log(`Socket ${socket.id} joined session ${sessionId}`);
    });

    // Real-time message
    socket.on('message', async (data) => {
        const { sessionId, content, userId } = data;

        // Emit to session room (for real-time updates)
        io.to(sessionId).emit('message-received', {
            sessionId,
            timestamp: new Date().toISOString(),
            isUser: true,
        });
    });

    // Real-time audio stream
    socket.on('audio-stream', async (data) => {
        const { sessionId, audioChunk } = data;
        // Process audio chunk for real-time analysis
        io.to(sessionId).emit('audio-processing', { status: 'processing' });
    });

    // Real-time video frame
    socket.on('video-frame', async (data) => {
        const { sessionId, frameData } = data;
        // Process video frame for real-time facial analysis
        io.to(sessionId).emit('video-processing', { status: 'processing' });
    });

    // Disconnect
    socket.on('disconnect', () => {
        console.log('Client disconnected:', socket.id);
    });
});

// Data retention cleanup job (runs daily at 3 AM)
cron.schedule('0 3 * * *', async () => {
    console.log('Running data retention cleanup...');

    try {
        const now = new Date();

        // Delete expired messages
        const expiredMessages = await collections.messages
            .where('expiresAt', '<=', now)
            .limit(500)
            .get();

        if (!expiredMessages.empty) {
            const batch = db.batch();
            expiredMessages.forEach(doc => batch.delete(doc.ref));
            await batch.commit();
            console.log(`Deleted ${expiredMessages.size} expired messages`);
        }

        // Delete expired sessions
        const expiredSessions = await collections.sessions
            .where('expiresAt', '<=', now)
            .limit(500)
            .get();

        if (!expiredSessions.empty) {
            const batch = db.batch();
            expiredSessions.forEach(doc => batch.delete(doc.ref));
            await batch.commit();
            console.log(`Deleted ${expiredSessions.size} expired sessions`);
        }

        // Delete expired risk scores
        const expiredScores = await collections.riskScores
            .where('expiresAt', '<=', now)
            .limit(500)
            .get();

        if (!expiredScores.empty) {
            const batch = db.batch();
            expiredScores.forEach(doc => batch.delete(doc.ref));
            await batch.commit();
            console.log(`Deleted ${expiredScores.size} expired risk scores`);
        }

        console.log('Data retention cleanup completed');
    } catch (error) {
        console.error('Data retention cleanup error:', error);
    }
}, {
    timezone: 'UTC',
});

// Error handling middleware
app.use((err, req, res, next) => {
    console.error('Server error:', err);

    res.status(err.status || 500).json({
        success: false,
        error: process.env.NODE_ENV === 'development'
            ? err.message
            : 'Internal server error',
    });
});

// 404 handler
app.use((req, res) => {
    res.status(404).json({
        success: false,
        error: 'Endpoint not found',
    });
});

// Start server
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
    console.log(`
╔═══════════════════════════════════════════════════╗
║  Mental Health Support System - Backend Server    ║
╠═══════════════════════════════════════════════════╣
║  Status: Running                                  ║
║  Port: ${PORT}                                        ║
║  Environment: ${process.env.NODE_ENV || 'development'}                       ║
║  API: http://localhost:${PORT}/api                    ║
╚═══════════════════════════════════════════════════╝
  `);
});

module.exports = { app, server, io };
