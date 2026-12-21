<div align="center">

# Udhaar se Udaan

**A kirana's khata already records who pays back on time. We turn that record into first-time credit on Paytm.**

[![Hackathon](https://img.shields.io/badge/Paytm-Build%20for%20India%20AI%20Hackathon-00A3E0?style=for-the-badge)](https://devsemble.com/hackathons/paytm-build-for-india-ai-hackathon-bengaluru-by-paytm)
[![Theme](https://img.shields.io/badge/Theme-Credit-0B2545?style=for-the-badge)](#1-team-and-theme)
[![Team](https://img.shields.io/badge/Team-Radioactive-12855A?style=for-the-badge)](#1-team-and-theme)
[![Status](https://img.shields.io/badge/Status-Working%20prototype-F2A900?style=for-the-badge)](#roadmap)
[![Download APK](https://img.shields.io/badge/Android-Download%20APK-3DDC84?style=for-the-badge&logo=android&logoColor=white)](https://github.com/Aspirant200715/Udhar_Se_Udaan/releases/latest/download/udhaar-se-udaan.apk)

[Try the app](#try-the-app) ·
[The idea](#3-the-idea) ·
[Why trust the AI](#why-you-can-trust-the-ai) ·
[Why not a credit card](#why-not-just-a-credit-card) ·
[Pilot](#7-first-pilot-45-days) ·
[Sources](#sources)

<br>

<img src="docs/screenshots/speak.png" width="230" alt="Speak your khata: hold the button and say the name, amount and udhaar or repayment">&nbsp;&nbsp;
<img src="docs/screenshots/voice-ai.png" width="230" alt="The voice note understood with AI: Sunita didi, ₹340 udhaar, confidence 100%">&nbsp;&nbsp;
<img src="docs/screenshots/customer-match.png" width="230" alt="The right khata preselected, with phone endings telling apart two customers named Sunita">

<sub>Speak the entry in Hindi, Kannada or English · AI reads it · the right customer is picked, even when two share a name</sub>

</div>

---

## Try the app

**[Download the Android APK](https://github.com/Aspirant200715/Udhar_Se_Udaan/releases/latest/download/udhaar-se-udaan.apk)** (v1.2.0). It talks to our hosted API, so it works on any Android phone with internet.

1. Install the APK. Android will ask you to allow installs from your browser or file manager.
2. Open the app and tap **Shopkeeper** or **Customer (Sunita)**. The OTP is always `123456`.
3. The first login can take up to a minute while the free server wakes up.

As the shopkeeper, open **Speak**, hold the mic and say *"सुनीता दीदी को तीन सौ चालीस रुपये उधार लिख दो"*. Or tap **Scan paper khata** and photograph a handwritten page. The full five-minute demo is in [docs/DEMO.md](docs/DEMO.md).

> [!NOTE]
> This is a demo: only the demo accounts can log in, and the OTP, KYC, lender and money movement are simulated.

---

## Table of contents

- [Try the app](#try-the-app)
- [The problem in one minute](#the-problem-in-one-minute)
- [1. Team and theme](#1-team-and-theme)
- [2. Customer and problem](#2-customer-and-problem)
- [3. The idea](#3-the-idea)
  - [How it works](#how-it-works)
  - [What the AI does](#what-the-ai-does)
  - [Why you can trust the AI](#why-you-can-trust-the-ai)
- [4. Market and capture](#4-market-and-capture)
- [5. Why Paytm](#5-why-paytm)
  - [Why not just a credit card?](#why-not-just-a-credit-card)
- [6. Regulatory and partner route](#6-regulatory-and-partner-route)
- [7. First pilot: 45 days](#7-first-pilot-45-days)
- [8. What we need](#8-what-we-need)
- [Prototype plan](#prototype-plan)
- [Roadmap](#roadmap)
- [Repository contents](#repository-contents)
- [Sources](#sources)

---

## The problem in one minute

Owing money to the local shop is the most common way Indian households borrow. **30.2%** of households do it, compared with **11.9%** who borrow from banks ([CEDA Ashoka, CMIE-CPHS data](https://ceda.ashoka.edu.in/where-do-indian-households-borrow-money-from/)).

The shopkeeper lends interest-free, keeps track on paper, and spends hours chasing dues. The customer can repay on time for years and still have **no credit history**, so when they need formal credit, banks treat them as unknown. About **48 crore** Indian adults are in this position ([TransUnion CIBIL](https://newsroom.transunioncibil.com/more-than-160-million-indians-are-credit-underserved/)).

> [!NOTE]
> This repository holds our submission for the [Paytm Build for India AI Hackathon, Bengaluru](https://devsemble.com/hackathons/paytm-build-for-india-ai-hackathon-bengaluru-by-paytm). The sections below follow the hackathon's eight-point proposal template.

---

## 1. Team and theme

| | |
|---|---|
| **Team** | Radioactive |
| **Theme** | Credit: grow the book and the segments |
| **Track** | Credit that shows up at the right moment |
| **Also touches** | Payments (the next 100 million users) and cross-cutting plays (conversations in Indian languages) |

---

## 2. Customer and problem

| Who has the problem | How they cope today | What is broken |
|---|---|---|
| Daily-needs kirana owners, and the Tier 2 to 4 households who keep a monthly tab with them | A paper khata, or memory. The shop funds the tab out of stock money and collects in person | Shop cash sits in unpaid tabs. Only about half of store owners keep any written record, and owners spend around 8 hours a week chasing repayment ([LBS Wheeler Institute](https://wheelerblog.london.edu/between-trust-and-trade-on-informal-credit-networks-in-india-2/)). The customer builds no credit history |

---

## 3. The idea

The shopkeeper says each udhaar entry out loud. AI works out who repays on time and offers those customers [Paytm Postpaid on UPI](https://inc42.com/buzz/paytm-relaunches-bnpl-product-as-credit-line-on-upi-service/). Their next tab is a QR scan: the shop gets paid at once and the customer starts a credit history.

### How it works

```mermaid
flowchart LR
    A["Speak<br/>'Sunita didi, ₹340 udhaar'"] --> B["Score<br/>AI ranks repayers<br/>from khata behaviour"]
    B --> C["Graduate<br/>Voice consent call<br/>opens Postpaid Mini"]
    C --> D["Scan and settle<br/>Customer pays the same QR<br/>on credit"]
    D --> E["Shop paid instantly<br/>Lender holds the risk<br/>Customer builds history"]
```

1. **Speak.** The shopkeeper says "Sunita didi, ₹340 udhaar" in Kannada, Hindi or Hinglish. The Paytm app or Soundbox logs it.
2. **Score.** AI ranks customers on how they repay: days taken, streaks, bill size, and UPI history if they consent.
3. **Graduate.** A call in the customer's language explains the terms, takes consent and opens Postpaid Mini (₹250 to ₹1,000).
4. **Scan and settle.** Next time, she scans the same QR using her credit line. The Soundbox says "₹340 received". The shop is paid and the lender holds the risk.

### What the AI does

| Job | Why it needs AI |
|---|---|
| **Voice to ledger** | Shopkeepers talk; they don't type. Mixed-language speech has to become clean, structured entries |
| **Thin-file scoring** | These customers have no bureau record. The only signal is how they paid the khata |
| **Vernacular agent** | Consent, questions and reminders happen by voice, in the customer's own language |

Without the AI, the shopkeeper is back to a paper notebook and nobody gets scored.

### Why you can trust the AI

| Guardrail | How it works |
|---|---|
| **The lender decides** | AI only shortlists. The lender's own credit policy and KYC approve every line |
| **Two-way ledger** | The Soundbox reads each entry back to the shopkeeper, and the customer confirms or disputes it by SMS |
| **Start small** | Limits begin at ₹250 and rise only after on-time repayment. Per-shop caps, checked against the shop's UPI sales, stop fake customers |
| **Shadow mode first** | For the first 20 days of the pilot the AI scores customers but no credit is given, so predictions are tested before money moves |
| **Explainable** | Every offer lists its reasons. No gender, caste or religion inputs. Calls follow lender-approved scripts and are recorded |

---

## 4. Market and capture

| | |
|---|---|
| **Segment** | Paytm-device kiranas and their regular udhaar customers, mostly new to credit |
| **Addressable** | 1.51 crore device merchants × ~60% daily-needs × ~25 udhaar customers ≈ **22 crore relationships**\* |
| **12 to 24 months** | 5 lakh kiranas (~3% of the base) × 8 graduates each = **40 lakh credit lines**, about ₹600 crore of spend a month\* |
| **How Paytm earns** | Lender distribution fees, credit-on-UPI interchange, and more merchant loans to shops whose cash flow is now visible |

<sub>\* Team estimates, to be tested in the pilot.</sub>

---

## 5. Why Paytm

BharatPe and others help shops track udhaar. Paytm already has the credit line on UPI to replace it.

- **Distribution.** 1.51 crore subscription merchants with a trusted Soundbox on the counter ([Paytm Q4 FY26 earnings](https://paytm.com/document/ir/financial-results/fy2025-26/Paytm_Earning-Release-Q4-FY-2026.pdf)).
- **The rails are live.** Postpaid on UPI with [Suryoday SFB](https://businessupturn.com/sectors/fintech/paytm-launches-postpaid-credit-line-on-upi-in-partnership-with-suryoday-small-finance-bank/) and Postpaid Mini with ABFL. We bring them new customers.
- **Headroom.** Merchant lending reaches only about 7% of device merchants. Shops whose udhaar gets paid have the cash and the data for their own loans.

### Why not just a credit card?

| | Credit card | Udhaar se Udaan |
|---|---|---|
| **Needs to get started** | A bureau score or income proof | Repayment history the shop already has |
| **Smallest useful limit** | Too high for a ₹50 to ₹500 grocery tab | Starts at ₹250 |
| **Works at the kirana** | Needs a card machine or card-on-UPI | The QR the shop already has |
| **Where it leads** | Only to people who already qualify | A bureau record that later qualifies her for a card |

Cards serve people who already have a credit history. This product serves the people who don't, and it gets them to a card later.

---

## 6. Regulatory and partner route

> [!IMPORTANT]
> A regulated lender does all the lending. The kirana only refers, and only with the customer's consent.

- **Licences.** Paytm acts as the Lending Service Provider under the [RBI (Digital Lending) Directions, 2025](https://www.rbi.org.in/Scripts/FS_Notification.aspx?Id=12848). A partner bank or small finance bank issues the UPI credit line, since NBFCs [can't issue one yet](https://research.finbox.in/blog/credit-line-on-upi-providers-india/). ABFL covers small tickets.
- **DPDP Act.** Voice plus OTP consent before any khata data reaches a lender, revocable any time. The Key Fact Statement is read out in the customer's language.
- **Open questions.**
  - Can the kirana earn a referral fee?
  - What interchange applies to credit-line UPI at small shops?
  - Will lenders accept khata history as alternate data in their credit policy?

---

## 7. First pilot: 45 days

| | |
|---|---|
| **Where** | 200 Soundbox kiranas in Tumakuru, Karnataka (Kannada and Hindi) |
| **Days 1 to 20** | Voice khata goes live. AI scores customers in shadow mode, with no credit given |
| **Days 21 to 45** | Top-scored customers get Postpaid Mini |

**The one metric:** first-cycle on-time repayment by graduated customers.

| Target | Kill |
|:---:|:---:|
| **≥ 95%** | **< 88%** |

We also track offer take-up (target ≥ 20%) and kiranas logging udhaar every week (target ≥ 60%).

---

## 8. What we need

| People | Budget | Data access | Partners |
|---|---|---|---|
| A credit-risk partner, a merchant-ops PM, 4 to 6 field agents | About ₹5 lakh opex. About ₹16 lakh of credit stays on the lender's books\* | Settlement data for the 200 pilot shops, and Postpaid repayment results | Suryoday and ABFL sandboxes, [Bhashini](https://bhashini.gov.in/) or [Sarvam](https://www.sarvam.ai/) for voice, Soundbox announcement API |

---

## Prototype

A working Android app and hosted API, built for the offline round.

| Part | What it does |
|---|---|
| **Voice khata** | Hold to talk in Hindi, Kannada or English. Gnani speech-to-text, then a Groq LLM (Llama 3.3) picks the customer, amount and type. Rules keep the digits that were heard and take over if the AI is busy |
| **Same-name customers** | "Sunita didi" picks the exact khata. A bare "Sunita" shows a warning and the phone endings instead of guessing; "Sharma wali Sunita" lets the AI choose |
| **Paper khata scan** | Photograph a handwritten page; Qwen 3.8 vision on Groq reads each line into a draft entry for review |
| **Customer app** | Sees every entry across shops and confirms or disputes it |
| **Credit shortlist** | Explainable reasons (on-time share, repayment speed, history) for each customer |
| **Consent to Postpaid** | OTP consent, simulated KYC and lender, Key Fact Statement read aloud, then pay at the shop's QR and repay |

Stack: React Native (Expo), Node.js with Fastify, Prisma and PostgreSQL, shared Zod contracts, about 250 automated tests with CI, hosted on Render and Neon.

> [!NOTE]
> Lender and UPI calls are simulated in the prototype. No real credit is issued.

---

## Roadmap

- [x] Problem research and proposal
- [x] One-pager submitted
- [x] Voice-to-ledger prototype
- [x] Scoring model with reason codes
- [x] Vernacular consent flow
- [x] Paper khata scan and same-name handling
- [x] Android APK release
- [x] Offline pitch round in Bengaluru (finalist)
- [ ] Pilot with real kiranas and a lending partner

---

## Repository contents

| Path | What it is |
|---|---|
| [`apps/api`](./apps/api) | Fastify API: ledger, voice and scan AI, shortlist, consent, credit, payments |
| [`apps/mobile`](./apps/mobile) | React Native (Expo) app for shopkeepers and customers |
| [`packages/shared`](./packages/shared) | Zod contracts shared by the API and the app |
| [`docs`](./docs) | Architecture, API, demo script and deployment notes |

To run it locally, see [CONTRIBUTING.md](./CONTRIBUTING.md).

---

## Sources

| Claim | Source |
|---|---|
| 30.2% of households owe money to local shops, 11.9% borrow from banks | [CEDA Ashoka, "Where do Indian households borrow money from?" (CMIE-CPHS, 2022)](https://ceda.ashoka.edu.in/where-do-indian-households-borrow-money-from/) |
| About 48 crore adults are credit unserved | [TransUnion CIBIL](https://newsroom.transunioncibil.com/more-than-160-million-indians-are-credit-underserved/), [Business Standard](https://www.business-standard.com/amp/article/finance/despite-policy-efforts-half-of-indian-adults-credit-unserved-report-122042500837_1.html) |
| Store owners' record keeping and time spent chasing dues | [LBS Wheeler Institute, "Between Trust and Trade"](https://wheelerblog.london.edu/between-trust-and-trade-on-informal-credit-networks-in-india-2/) |
| 1.51 crore subscription merchants, ~7% lending penetration | [Paytm Q4 FY26 earnings release](https://paytm.com/document/ir/financial-results/fy2025-26/Paytm_Earning-Release-Q4-FY-2026.pdf) |
| Paytm Postpaid as a credit line on UPI | [Inc42](https://inc42.com/buzz/paytm-relaunches-bnpl-product-as-credit-line-on-upi-service/), [Business Upturn](https://businessupturn.com/sectors/fintech/paytm-launches-postpaid-credit-line-on-upi-in-partnership-with-suryoday-small-finance-bank/) |
| NBFCs can't issue credit lines on UPI yet | [FinBox Research](https://research.finbox.in/blog/credit-line-on-upi-providers-india/) |
| Lending Service Provider rules | [RBI (Digital Lending) Directions, 2025](https://www.rbi.org.in/Scripts/FS_Notification.aspx?Id=12848) |
| Hackathon brief and template | [devSemble event page](https://devsemble.com/hackathons/paytm-build-for-india-ai-hackathon-bengaluru-by-paytm) |

---

<div align="center">

Built by **Team Radioactive** for the [Paytm Build for India AI Hackathon](https://devsemble.com/hackathons/paytm-build-for-india-ai-hackathon-bengaluru-by-paytm), Bengaluru, December 2026.

</div>
