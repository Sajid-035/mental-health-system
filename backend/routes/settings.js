const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { collections } = require('../config/firebase');
const { verifyToken } = require('../middleware/auth');
const { encrypt, decrypt } = require('../middleware/encryption');

// Get user settings
router.get('/', verifyToken, async (req, res) => {
    try {
        const userDoc = await collections.users.doc(req.user.uid).get();

        if (!userDoc.exists) {
            return res.status(404).json({ success: false, error: 'User not found' });
        }

        const userData = userDoc.data();

        res.json({
            success: true,
            data: {
                consent: userData.consent,
                settings: userData.settings,
                anonymousMode: userData.anonymousMode,
            },
        });
    } catch (error) {
        console.error('Get settings error:', error);
        res.status(500).json({ success: false, error: 'Failed to get settings' });
    }
});

// Update settings
router.put('/', verifyToken, async (req, res) => {
    try {
        const { settings } = req.body;

        if (!settings || typeof settings !== 'object') {
            return res.status(400).json({ success: false, error: 'Invalid settings' });
        }

        const allowedSettings = ['preferredModality', 'notifications', 'darkMode', 'language'];
        const filteredSettings = {};

        Object.keys(settings).forEach(key => {
            if (allowedSettings.includes(key)) {
                filteredSettings[key] = settings[key];
            }
        });

        await collections.users.doc(req.user.uid).update({
            settings: filteredSettings,
        });

        res.json({
            success: true,
            message: 'Settings updated',
            data: { settings: filteredSettings },
        });
    } catch (error) {
        console.error('Update settings error:', error);
        res.status(500).json({ success: false, error: 'Failed to update settings' });
    }
});

// Get trusted contacts
router.get('/trusted-contacts', verifyToken, async (req, res) => {
    try {
        const contactsSnapshot = await collections.trustedContacts
            .where('userId', '==', req.user.uid)
            .get();

        const contacts = contactsSnapshot.docs.map(doc => {
            const data = doc.data();
            return {
                id: doc.id,
                name: data.name,
                relationship: data.relationship,
                preferredMethod: data.preferredMethod,
                isActive: data.isActive,
                addedAt: data.addedAt,
            };
        });

        res.json({
            success: true,
            data: { contacts },
        });
    } catch (error) {
        console.error('Get contacts error:', error);
        res.status(500).json({ success: false, error: 'Failed to get trusted contacts' });
    }
});

// Add trusted contact
router.post('/trusted-contacts', verifyToken, [
    body('name').trim().notEmpty(),
    body('relationship').trim().notEmpty(),
    body('contact').trim().notEmpty(),
    body('preferredMethod').isIn(['email', 'sms', 'app']),
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, errors: errors.array() });
        }

        const { name, relationship, contact, preferredMethod } = req.body;

        // Check contact limit (max 5)
        const existingContacts = await collections.trustedContacts
            .where('userId', '==', req.user.uid)
            .get();

        if (existingContacts.size >= 5) {
            return res.status(400).json({
                success: false,
                error: 'Maximum 5 trusted contacts allowed'
            });
        }

        const contactData = {
            userId: req.user.uid,
            name,
            relationship,
            contactInfo: encrypt(contact), // Encrypted
            preferredMethod,
            isActive: true,
            addedAt: new Date(),
            verifiedAt: null,
        };

        const docRef = await collections.trustedContacts.add(contactData);

        // Log addition
        await collections.auditLogs.add({
            action: 'trusted_contact_added',
            userId: req.user.uid,
            contactId: docRef.id,
            timestamp: new Date(),
        });

        res.status(201).json({
            success: true,
            message: 'Trusted contact added',
            data: {
                id: docRef.id,
                name,
                relationship,
                preferredMethod,
            },
        });
    } catch (error) {
        console.error('Add contact error:', error);
        res.status(500).json({ success: false, error: 'Failed to add trusted contact' });
    }
});

// Update trusted contact
router.put('/trusted-contacts/:contactId', verifyToken, async (req, res) => {
    try {
        const { contactId } = req.params;
        const { name, relationship, contact, preferredMethod, isActive } = req.body;

        const contactDoc = await collections.trustedContacts.doc(contactId).get();

        if (!contactDoc.exists || contactDoc.data().userId !== req.user.uid) {
            return res.status(404).json({ success: false, error: 'Contact not found' });
        }

        const updates = {};
        if (name) updates.name = name;
        if (relationship) updates.relationship = relationship;
        if (contact) updates.contactInfo = encrypt(contact);
        if (preferredMethod) updates.preferredMethod = preferredMethod;
        if (typeof isActive === 'boolean') updates.isActive = isActive;
        updates.updatedAt = new Date();

        await collections.trustedContacts.doc(contactId).update(updates);

        res.json({
            success: true,
            message: 'Trusted contact updated',
        });
    } catch (error) {
        console.error('Update contact error:', error);
        res.status(500).json({ success: false, error: 'Failed to update trusted contact' });
    }
});

// Remove trusted contact
router.delete('/trusted-contacts/:contactId', verifyToken, async (req, res) => {
    try {
        const { contactId } = req.params;

        const contactDoc = await collections.trustedContacts.doc(contactId).get();

        if (!contactDoc.exists || contactDoc.data().userId !== req.user.uid) {
            return res.status(404).json({ success: false, error: 'Contact not found' });
        }

        await collections.trustedContacts.doc(contactId).delete();

        // Log removal
        await collections.auditLogs.add({
            action: 'trusted_contact_removed',
            userId: req.user.uid,
            timestamp: new Date(),
        });

        res.json({
            success: true,
            message: 'Trusted contact removed',
        });
    } catch (error) {
        console.error('Remove contact error:', error);
        res.status(500).json({ success: false, error: 'Failed to remove trusted contact' });
    }
});

// Request data export
router.post('/export-data', verifyToken, async (req, res) => {
    try {
        // Create export request
        const exportRequest = {
            userId: req.user.uid,
            status: 'pending',
            requestedAt: new Date(),
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
        };

        const docRef = await collections.auditLogs.add({
            action: 'data_export_requested',
            ...exportRequest,
        });

        res.json({
            success: true,
            message: 'Data export requested. You will receive your data within 7 days.',
            data: { requestId: docRef.id },
        });
    } catch (error) {
        console.error('Export data error:', error);
        res.status(500).json({ success: false, error: 'Failed to request data export' });
    }
});

// Request data deletion
router.post('/delete-data', verifyToken, async (req, res) => {
    try {
        const { confirmDelete, deleteType = 'sessions' } = req.body;

        if (confirmDelete !== 'DELETE') {
            return res.status(400).json({
                success: false,
                error: 'Confirm deletion by sending confirmDelete: "DELETE"'
            });
        }

        let deletedCount = 0;

        if (deleteType === 'sessions' || deleteType === 'all') {
            // Delete sessions
            const sessionsSnapshot = await collections.sessions
                .where('userId', '==', req.user.uid)
                .get();

            const batch = collections.sessions.firestore.batch();
            sessionsSnapshot.forEach(doc => {
                batch.delete(doc.ref);
                deletedCount++;
            });
            await batch.commit();
        }

        if (deleteType === 'messages' || deleteType === 'all') {
            // Delete messages
            const messagesSnapshot = await collections.messages
                .where('userId', '==', req.user.uid)
                .get();

            const batch = collections.messages.firestore.batch();
            messagesSnapshot.forEach(doc => batch.delete(doc.ref));
            await batch.commit();
        }

        if (deleteType === 'riskScores' || deleteType === 'all') {
            // Delete risk scores
            const scoresSnapshot = await collections.riskScores
                .where('userId', '==', req.user.uid)
                .get();

            const batch = collections.riskScores.firestore.batch();
            scoresSnapshot.forEach(doc => batch.delete(doc.ref));
            await batch.commit();
        }

        // Log deletion
        await collections.auditLogs.add({
            action: 'data_deleted',
            userId: req.user.uid,
            deleteType,
            deletedCount,
            timestamp: new Date(),
        });

        res.json({
            success: true,
            message: `Data deleted successfully`,
            data: { deletedCount },
        });
    } catch (error) {
        console.error('Delete data error:', error);
        res.status(500).json({ success: false, error: 'Failed to delete data' });
    }
});

module.exports = router;
