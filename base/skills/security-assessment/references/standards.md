# Standards

Versions checked on 2026-12-23. If today is more than six months later, say in the report that they may be out of date.

Do not cite a requirement ID from memory. Cite one only after reading it in the source; otherwise name the category or chapter below, or leave it out.

| Standard | Version | Use for | Source |
| --- | --- | --- | --- |
| OWASP Top 10 | 2025 | Risk categories | https://top10.owasp.org/2025 |
| OWASP ASVS | 5.0.0 (May 2025) | Verification baseline | https://github.com/OWASP/ASVS |
| OWASP API Security Top 10 | 2023 | APIs | https://api-security.owasp.org/editions/2023/en/0x11-t10/ |
| OWASP Top 10 for LLM Applications | 2026 | LLM features | https://genai.owasp.org/resource/owasp-genai-llm-top-10-2026/ |
| OWASP Top 10 for Agentic Applications | 2026 (published December 2025) | Agents and tools | https://genai.owasp.org/top-10-for-agentic-applications-2026/ |
| NIST SSDF, SP 800-218 | 1.1 (1.2 was still a draft) | Delivery practices | https://csrc.nist.gov/projects/ssdf/publications |
| NIST CSF | 2.0 | Programme-level gaps | https://www.nist.gov/cyberframework |
| CIS Benchmarks | Versioned per platform | Infrastructure | https://www.cisecurity.org/cis-benchmarks |
| CVSS | 4.0 | Dependency CVE input | https://www.first.org/cvss/v4-0/ |
| EPSS | Model version not confirmed | Dependency CVE input | https://www.first.org/epss/ |
| CISA KEV | Live catalogue | Known exploitation | https://www.cisa.gov/known-exploited-vulnerabilities-catalog |

## ASVS level by risk tier

L1 for Low and Medium, L2 for High, L3 for Critical. These levels are this skill's choice; read the level definitions in ASVS before quoting them.

## OWASP Top 10:2025

A01 Broken Access Control · A02 Security Misconfiguration · A03 Software Supply Chain Failures · A04 Cryptographic Failures · A05 Injection · A06 Insecure Design · A07 Authentication Failures · A08 Software or Data Integrity Failures · A09 Security Logging and Alerting Failures · A10 Mishandling of Exceptional Conditions

## ASVS 5.0 chapters

V1 Encoding and Sanitization · V2 Validation and Business Logic · V3 Web Frontend Security · V4 API and Web Service · V5 File Handling · V6 Authentication · V7 Session Management · V8 Authorization · V9 Self-contained Tokens · V10 OAuth and OIDC · V11 Cryptography · V12 Secure Communication · V13 Configuration · V14 Data Protection · V15 Secure Coding and Architecture · V16 Security Logging and Error Handling · V17 WebRTC

## API Security Top 10 2023

API1 Broken Object Level Authorization · API2 Broken Authentication · API3 Broken Object Property Level Authorization · API4 Unrestricted Resource Consumption · API5 Broken Function Level Authorization · API6 Unrestricted Access to Sensitive Business Flows · API7 Server Side Request Forgery · API8 Security Misconfiguration · API9 Improper Inventory Management · API10 Unsafe Consumption of APIs

## LLM Applications 2026

LLM01 Prompt Injection · LLM02 Sensitive Information Disclosure · LLM03 Excessive Agency · LLM04 Supply Chain · LLM05 Data and Model Poisoning · LLM06 Unbounded Consumption · LLM07 Misinformation · LLM08 Hidden Context Exposure · LLM09 Vector and Embedding Weaknesses · LLM10 Improper Output Handling

## Agentic Applications 2026

ASI01 Agent Goal Hijack · ASI02 Tool Misuse and Exploitation · ASI03 Identity and Privilege Abuse · ASI04 Agentic Supply Chain Vulnerabilities · ASI05 Unexpected Code Execution · ASI06 Memory and Context Poisoning · ASI07 Insecure Inter-Agent Communication · ASI08 Cascading Failures · ASI09 Human-Agent Trust Exploitation · ASI10 Rogue Agents

## Compliance

SOC 2, ISO/IEC 27001, GDPR, HIPAA, PCI DSS and India's DPDP Act: only when the user says they apply, as a gap analysis. Never state compliance or certification.
