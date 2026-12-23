# Identity and access

- **MFA:** required for administrators, cloud, source control and CI. Enforcement is rarely visible: `Not Verified` with a question.
- **Least privilege:** roles defined in code, seeds and IaC; default role for a new user.
- **Service accounts:** one per service, scoped, no shared human credentials, no standing admin.
- **Tokens:** short lifetime, audience and issuer checked, refresh rotation, revocation that actually takes effect.
- **Offboarding and revocation:** how access is removed for people and keys. Ask.
