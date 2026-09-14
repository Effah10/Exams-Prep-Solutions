# Exam Preparation Solutions Platform

Source of truth for the TabTech Systems WASSCE exam preparation platform.

## Implementation order

1. Project foundation
2. Database and security
3. Authentication and authorisation
4. Admin content management
5. CBT engine
6. Access plans and subscriptions
7. Payments
8. Results, progress and recommendations
9. AI learning support
10. FAQ, support and platform management
11. Protection, testing and deployment preparation

Security belongs in the foundation. Public is unauthenticated access, not a stored role. The database only needs `student` and `admin`.

Scores, payment activation, AI requests and sensitive admin actions stay in trusted server code.

## Current stage

Stage 4: admin content management for subjects, topics and questions. Authentication remains in place. Custom SMTP and first-admin promotion are still outstanding configuration items. Do not start Stage 5 until this stage is approved.
