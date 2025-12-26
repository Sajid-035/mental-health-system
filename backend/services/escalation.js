const { collections } = require('../config/firebase');
const { encrypt, anonymizeForReview } = require('../middleware/encryption');

class EscalationService {
    constructor() {
        // Notification templates
        this.templates = {
            trustedContact: {
                subject: 'Someone may need your support',
                body: `You were listed as a trusted contact by someone who may need support right now. 

We're reaching out because we want to make sure they have someone to turn to. You don't need to do anything specific - just being there and checking in can make a real difference.

If you'd like to reach out to them, a simple message like "Hey, I was thinking about you. How are you doing?" can mean a lot.

If you're concerned about their safety, please consider contacting a mental health professional or crisis helpline.

National Suicide Prevention Lifeline: 988
Crisis Text Line: Text HOME to 741741

This message was sent through a mental health support application. No personal information or conversation details have been shared.`,
            },
            safetyCheck: {
                prompts: [
                    "I want to check in with you. Are you feeling safe right now?",
                    "I'm here with you. Can you tell me how you're doing in this moment?",
                    "I care about your wellbeing. Is there anything concerning you right now?",
                ],
            },
            groundingExercises: [
                {
                    name: 'Deep Breathing',
                    instructions: "Let's try some deep breathing together. Breathe in slowly for 4 counts... hold for 4 counts... and breathe out for 4 counts. Let's do this 3 times together.",
                },
                {
                    name: '5-4-3-2-1 Grounding',
                    instructions: "Let's try a grounding exercise. Name 5 things you can see, 4 things you can touch, 3 things you can hear, 2 things you can smell, and 1 thing you can taste.",
                },
                {
                    name: 'Safe Place Visualization',
                    instructions: "Close your eyes if comfortable. Imagine a place where you feel completely safe and calm. It could be real or imaginary. Describe what you see, hear, and feel there.",
                },
            ],
            copingStrategies: [
                "Talk to someone you trust about how you're feeling",
                "Write down your thoughts in a journal",
                "Take a short walk or do some gentle movement",
                "Listen to calming music",
                "Practice slow, deep breathing",
                "Reach out to a crisis helpline if you need immediate support",
            ],
            resources: {
                crisis: [
                    { name: 'National Suicide Prevention Lifeline', contact: '988', type: 'phone' },
                    { name: 'Crisis Text Line', contact: 'Text HOME to 741741', type: 'text' },
                    { name: 'International Association for Suicide Prevention', contact: 'https://www.iasp.info/resources/Crisis_Centres/', type: 'web' },
                ],
                general: [
                    { name: 'SAMHSA National Helpline', contact: '1-800-662-4357', type: 'phone' },
                    { name: 'NAMI Helpline', contact: '1-800-950-6264', type: 'phone' },
                ],
            },
        };
    }

    // Execute Tier 1: In-App Support
    async executeTier1(userId, sessionId, riskAssessment) {
        const response = {
            tier: 1,
            actions: [],
            messages: [],
        };

        // Select appropriate grounding exercise
        const exercise = this.templates.groundingExercises[
            Math.floor(Math.random() * this.templates.groundingExercises.length)
        ];
        response.actions.push({
            type: 'grounding_exercise',
            data: exercise,
        });

        // Add coping strategies
        response.actions.push({
            type: 'coping_strategies',
            data: this.templates.copingStrategies.slice(0, 3),
        });

        // Log escalation
        await this.logEscalation(userId, sessionId, 1, 'in_app_support', response);

        return response;
    }

    // Execute Tier 2: Safety Check
    async executeTier2(userId, sessionId, riskAssessment) {
        const response = {
            tier: 2,
            actions: [],
            messages: [],
        };

        // Select safety check prompt
        const prompt = this.templates.safetyCheck.prompts[
            Math.floor(Math.random() * this.templates.safetyCheck.prompts.length)
        ];
        response.messages.push({
            type: 'safety_check',
            content: prompt,
            requiresResponse: true,
        });

        // Include resources
        response.actions.push({
            type: 'resources',
            data: this.templates.resources.crisis,
        });

        // Log escalation
        await this.logEscalation(userId, sessionId, 2, 'safety_check', response);

        return response;
    }

    // Execute Tier 3: Human Review
    async executeTier3(userId, sessionId, riskAssessment) {
        const response = {
            tier: 3,
            actions: [],
            messages: [],
            reviewerId: null,
        };

        // Create anonymized review request
        const reviewRequest = {
            sessionId,
            anonymousId: anonymizeForReview({ uid: userId }).anonymousId,
            riskScore: riskAssessment.fusedScore,
            confidence: riskAssessment.confidence,
            escalationTier: riskAssessment.escalation.tier,
            explainability: riskAssessment.explainability,
            status: 'pending',
            priority: riskAssessment.fusedScore > 0.8 ? 'high' : 'medium',
            createdAt: new Date(),
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hour review window
        };

        // Add to reviewer queue
        const docRef = await collections.reviewerQueue.add(reviewRequest);
        response.reviewRequestId = docRef.id;

        // Continue with in-app support while waiting for review
        const tier1Response = await this.executeTier1(userId, sessionId, riskAssessment);
        response.actions = tier1Response.actions;
        response.messages = [
            ...tier1Response.messages,
            {
                type: 'info',
                content: "I'm here to support you. A trained support person will also be checking in to make sure you're okay.",
            },
        ];

        // Log escalation
        await this.logEscalation(userId, sessionId, 3, 'human_review', response);

        return response;
    }

    // Execute Tier 4: Trusted Contact Notification (requires human approval)
    async executeTier4(userId, sessionId, riskAssessment, approvedByReviewer = false) {
        const response = {
            tier: 4,
            actions: [],
            messages: [],
            notificationsSent: [],
        };

        if (!approvedByReviewer) {
            // Queue for human approval first
            const tier3Response = await this.executeTier3(userId, sessionId, riskAssessment);
            tier3Response.pendingAction = 'trusted_contact_notification';
            return tier3Response;
        }

        // Get user's trusted contacts
        const contactsSnapshot = await collections.trustedContacts
            .where('userId', '==', userId)
            .where('isActive', '==', true)
            .get();

        if (contactsSnapshot.empty) {
            response.messages.push({
                type: 'info',
                content: "I want to make sure you have support. Would you like to add a trusted contact who can be there for you?",
            });
        } else {
            // Send notifications to trusted contacts
            for (const doc of contactsSnapshot.docs) {
                const contact = doc.data();
                const notification = await this.sendTrustedContactNotification(contact);
                response.notificationsSent.push({
                    contactId: doc.id,
                    method: contact.preferredMethod,
                    success: notification.success,
                });
            }

            response.messages.push({
                type: 'info',
                content: "We've reached out to someone you trust to check in on you. Remember, you're not alone.",
            });
        }

        // Include crisis resources
        response.actions.push({
            type: 'resources',
            data: this.templates.resources.crisis,
        });

        // Log escalation
        await this.logEscalation(userId, sessionId, 4, 'trusted_contact', response);

        return response;
    }

    // Execute Tier 5: Emergency Services (requires human approval or explicit crisis)
    async executeTier5(userId, sessionId, riskAssessment, approvedByReviewer = false) {
        const response = {
            tier: 5,
            actions: [],
            messages: [],
            emergencyTriggered: false,
        };

        // Only proceed with explicit human approval or immediate risk detection
        if (!approvedByReviewer && !riskAssessment.immediateRisk) {
            const tier4Response = await this.executeTier4(userId, sessionId, riskAssessment, false);
            tier4Response.pendingAction = 'emergency_services';
            return tier4Response;
        }

        // Immediate crisis response
        response.messages.push({
            type: 'crisis',
            content: `I'm very concerned about your safety right now. Please reach out to emergency services or a crisis line immediately.

National Suicide Prevention Lifeline: 988 (call or text)
Crisis Text Line: Text HOME to 741741
Emergency Services: 911

You matter, and there are people who want to help you through this.`,
        });

        response.actions.push({
            type: 'crisis_resources',
            data: this.templates.resources.crisis,
            priority: 'immediate',
        });

        // If approved by reviewer, log that emergency protocol was activated
        if (approvedByReviewer) {
            response.emergencyTriggered = true;
            // In a real system, this might trigger additional protocols
        }

        // Log escalation
        await this.logEscalation(userId, sessionId, 5, 'emergency', response);

        return response;
    }

    // Send notification to trusted contact
    async sendTrustedContactNotification(contact) {
        try {
            // In production, integrate with email/SMS service
            const notification = {
                contactId: contact.id,
                contactName: contact.name,
                method: contact.preferredMethod,
                template: 'trustedContact',
                sentAt: new Date(),
                status: 'sent',
            };

            // Log notification (without personal details)
            await collections.auditLogs.add({
                action: 'trusted_contact_notification',
                method: contact.preferredMethod,
                timestamp: new Date(),
                // No user or contact PII stored
            });

            return { success: true, notification };
        } catch (error) {
            console.error('Failed to send notification:', error.message);
            return { success: false, error: error.message };
        }
    }

    // Log escalation for audit trail
    async logEscalation(userId, sessionId, tier, type, response) {
        try {
            await collections.escalations.add({
                userId: encrypt(userId), // Encrypted for privacy
                sessionId,
                tier,
                type,
                timestamp: new Date(),
                // Store minimal info, no raw response content
                actionCount: response.actions?.length || 0,
                messageCount: response.messages?.length || 0,
            });
        } catch (error) {
            console.error('Failed to log escalation:', error.message);
        }
    }

    // Process reviewer decision
    async processReviewerDecision(reviewRequestId, reviewerId, decision, notes) {
        try {
            const reviewDoc = await collections.reviewerQueue.doc(reviewRequestId).get();

            if (!reviewDoc.exists) {
                return { success: false, error: 'Review request not found' };
            }

            const reviewData = reviewDoc.data();

            // Update review status
            await collections.reviewerQueue.doc(reviewRequestId).update({
                status: decision,
                reviewerId,
                reviewedAt: new Date(),
                notes: encrypt(notes), // Encrypted notes
            });

            // If approved, execute pending action
            if (decision === 'approved' && reviewData.pendingAction) {
                // Trigger appropriate escalation tier
                return {
                    success: true,
                    action: reviewData.pendingAction,
                    proceed: true,
                };
            }

            // Log reviewer action
            await collections.auditLogs.add({
                action: 'reviewer_decision',
                reviewRequestId,
                decision,
                timestamp: new Date(),
            });

            return { success: true, proceed: decision === 'approved' };
        } catch (error) {
            console.error('Failed to process reviewer decision:', error.message);
            return { success: false, error: error.message };
        }
    }

    // Main escalation handler
    async handleEscalation(userId, sessionId, riskAssessment) {
        const tier = riskAssessment.escalation.tier;

        switch (tier) {
            case 1:
                return await this.executeTier1(userId, sessionId, riskAssessment);
            case 2:
                return await this.executeTier2(userId, sessionId, riskAssessment);
            case 3:
                return await this.executeTier3(userId, sessionId, riskAssessment);
            case 4:
                return await this.executeTier4(userId, sessionId, riskAssessment);
            case 5:
                return await this.executeTier5(userId, sessionId, riskAssessment);
            default:
                return { tier: 0, actions: [], messages: [] };
        }
    }
}

module.exports = new EscalationService();
