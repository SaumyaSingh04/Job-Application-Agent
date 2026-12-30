# Job Agent: poori guide

Job Agent roz aapke liye jobs dhoondhta hai, unhe aapki profile se match karta hai, aur aapke ek click par company ke
form bharta hai ya email bhejta hai. Yeh aapke apne computer par chalta hai.

Technical details: [ARCHITECTURE.md](ARCHITECTURE.md). Naye computer par setup: [README](../README.md).

- [Roz ka istemal](#roz-ka-istemal)
- [App chalu aur band karna](#app-chalu-aur-band-karna)
- [Har page kya karta hai](#har-page-kya-karta-hai)
- [Form se apply](#form-se-apply)
- [Email se apply](#email-se-apply)
- [Jobs kahan se aati hain](#jobs-kahan-se-aati-hain)
- [AI kya karta hai](#ai-kya-karta-hai)
- [Limits](#limits)
- [Data aur suraksha](#data-aur-suraksha)
- [Dikkat aaye to](#dikkat-aaye-to)
- [App andar se kaise bana hai](#app-andar-se-kaise-bana-hai)
- [Settings (.env)](#settings-env)
- [Badlav ke baad check karna](#badlav-ke-baad-check-karna)

## Roz ka istemal

1. Subah 7 baje app khud nayi jobs dhoondhta hai. Computer band tha to app chalu hone ke baad dhoondhta hai.
2. Chrome mein notification aata hai ki aaj ki jobs taiyar hain.
3. **Apply** page kholein: http://localhost:3000/apply
4. Jo jobs nahi chahiye unhe untick karein, phir **Apply to N jobs** dabayein.
5. **By email** tab mein drafts padhein, phir **Send N emails** dabayein.
6. Apna kaam karte rahein. Kisi form ko aapki zaroorat hui to notification aayega. Us par click karein, form dekhein
   aur **Submit** dabayein. Aisi saari jobs **Needs you** tab mein bhi dikhti hain.

Aapke Apply ya Send dabaye bina kuch nahi bheja jaata.

## App chalu aur band karna

| Kaam | Kaise |
|---|---|
| Chalu karna | Project folder mein `start.cmd` par double-click |
| Kholna | http://localhost:3000 |
| Band karna | Taskbar ki chaaron "Job Agent" windows band karein |
| Computer restart ke baad | `start.cmd` dobara chalayein. App khud chalu nahi hota |

Search aur apply ke liye app ka chalu rehna zaroori hai. Form bharne ke liye Chrome bhi khula hona chahiye.

### Chrome extension

Extension aapke Chrome mein company ke form kholta aur bharta hai. Iske bina form se apply nahi hota.

1. `chrome://extensions` kholein aur **Developer mode** on karein.
2. **Load unpacked** dabakar `apps/extension/dist` folder chunein.
3. Apply page kholein. Extension khud jud jaata hai.

Extension ka code badle to `chrome://extensions` mein **Reload** dabayein, phir Apply page par F5.

## Har page kya karta hai

| Page | Kaam |
|---|---|
| **Apply** | Jobs dhoondhna aur ek click mein apply. Tabs: **To apply**, **Needs you**, **By email**, **Applied**, aur **Other sites** (jahan khud apply karna hai) |
| **My applications** | Kahan apply kiya aur ab kya status hai, har status ka alag tab. Job kholne par andar interview ki taiyari aur company ko email bhi hai |
| **Profile** | Resume aur aapki saari details ek jagah: naam, skills, salary, links, aur aam sawaalon ke jawab |
| **Statistics** | Applications ke numbers |
| **All jobs** | Mili hui saari jobs, country aur city filter ke saath. Yahan job haath se bhi jod sakte hain |
| **Saved searches** | Kisi khaas company ka job page. Har 6 ghante mein dekha jaata hai |

## Form se apply

**Apply** dabane ke baad har job ke saath yeh hota hai:

1. Extension form ko background tab mein kholta hai, ek saath 3 tak.
2. Aapki details aur resume bharta hai. Company ke extra sawaalon ke chhote jawab AI likhta hai.
3. Bhare hue form ko dobara check karta hai.
4. Form poora hai aur CAPTCHA nahi hai, to **khud submit karta hai**.
5. Warna tab khula rehta hai aur aapko notification milta hai.

Aapki zaroorat sirf do wajah se padti hai:

- **CAPTCHA:** Submit aapko dabana hota hai. App CAPTCHA ko kabhi bypass nahi karta. Kai companies ke form mein CAPTCHA hota hai.
- **Zaroori sawal ka jawab nahi pata:** app andaza nahi lagata. Jawab ek baar **Profile** mein likh dein, to agli baar khud bharega.

Ek waqt mein 5 tab tak aapka intezaar karte hain. Aapke Submit dabate hi tab band hota hai aur agla dikhta hai.

| Status | Matlab |
|---|---|
| Preparing | Resume ya letter ban raha hai (sirf jab har job ke liye alag resume ka option on ho) |
| Ready | Apply ke liye taiyar |
| In line | Aapne approve kiya, baari aane wali hai |
| Filling in | Form bhara ja raha hai |
| Needs you | Aapka Submit ya jawab chahiye. Job ke neeche wajah likhi hoti hai |
| Applied | Apply ho gaya |

Aapka uploaded resume bina badle jaata hai. Har job ke liye alag resume chahiye to Apply page par **Change** dabakar **Resume and options** mein on karein.

## Email se apply

Kuch companies form ki jagah email maangti hain. Aisi achhi match wali jobs ke liye har search 10 tak chhote email likhti hai.

- **Read or change the email** se padhein ya badlein. Badalne ke baad **Save changes** dabayein, tabhi wo bheja ja sakta hai.
- **Remove** se job hat jaati hai.
- Peeli chetavni wala draft pehle se ticked nahi hota. Us line ko check karke hi tick karein.
- Email aapke Gmail se, resume ke saath jaata hai, aur job **Applied** ho jaati hai.
- Address sirf wahi hota hai jo company ne khud likha ho. App address ka andaza nahi lagata.
- Disability support, fraud report ya privacy wale address par resume nahi bheja jaata.

Bhejne mein error aaye to dobara bhejne se pehle Gmail ka **Sent** folder dekh lein. Ho sakta hai email chala gaya ho.

Kisi ek company ko likhna ho to **My applications** mein job kholein aur **Email the company** istemal karein. Koi mana kare
to **Never write here** dabayein. Us address par phir kabhi email nahi jaayega.

## Jobs kahan se aati hain

| Source | Apply kaise |
|---|---|
| 80 companies ke job pages (Greenhouse, Lever, Ashby) | Ek click, extension se |
| Hacker News "Who is hiring?" | Email maangne wali jobs ek click mein |
| Himalayas, Remote OK, Remotive, Jobicy | Job ki apni site par, khud |
| LinkedIn, Naukri, Indeed, Wellfound, Foundit | App inhe scrape nahi karta. Job-alert email import karein ya job haath se jodein |

Yeh sab free hain aur card nahi maangte. LinkedIn jaisi sites automatic tools par rok lagati hain, aur account band ho sakta
hai, isliye unhe chhoda gaya hai.

**Match %** code nikalta hai, AI nahi: skills, experience, title aur location se. Jo job aapse bahut zyada experience maangti
hai, wo pehle se ticked nahi hoti. Ek hi job do jagah mile to ek hi baar dikhti hai.

## AI kya karta hai

- Company ke extra sawaalon ke chhote jawab
- Email drafts, aur aapke kehne par cover letter, resume aur interview ki taiyari

AI sirf OpenRouter se chalta hai. Pehle free models, aur wo fail hon ya limit aa jaaye to paid model, jiska paisa OpenRouter
credit se kat-ta hai.

AI sirf aapki profile, resume aur "Other facts" se likhta hai. Form ke kisi jawab mein aisa number ho jo kahin likha
nahi hai, to wo jawab khali chhoda jaata hai. Email mein aisa number chetavni ke saath dikhta hai. Gender aur citizenship AI ko nahi bheje jaate; wo seedhe aapki details se
bharte hain. Disability jaise niji sawal khali chhode jaate hain.

## Limits

| Kya | Kitna |
|---|---|
| Ek click mein apply | 40 jobs |
| 24 ghante mein applications | 100 |
| 24 ghante mein emails | 20 |
| Ek hi address par email | 30 din mein ek |
| Ek search mein email drafts | 10 |
| Apply dabane ke baad approval ki umar | 2 ghante, phir dobara Apply |
| Review ke intezaar mein jobs | 100 (pichhle 3 din ki). Isse zyada par roz ki search nayi form wali jobs nahi jodti |

## Data aur suraksha

- App sirf isi computer se khulta hai. Wi-Fi ke doosre devices ise nahi khol sakte.
- Database project ke `.data` folder mein hai. Resume ki file Cloudinary mein private rehti hai.
- Resume aur profile ki jaankari OpenRouter ko jaati hai jab AI kuch likhta hai. Roz ki search bhi email drafts ke liye AI chala sakti hai.
- Company ko sirf wahi jaata hai jo aap approve karte hain.
- `.env` mein aapke password aur keys hain. Yeh file kisi ko na bhejein.
- `.data` ya `.env` delete na karein. `.data` jaane se jobs aur applications ka poora record chala jaata hai.

## Dikkat aaye to

| Dikkat | Kya karein |
|---|---|
| Page nahi khulta, ya "The server could not be reached" | `start.cmd` chalayein, aadha minute rukein, F5 dabayein |
| Apply button band hai | Button ke neeche wajah likhi hai. Aksar extension juda nahi hota ya naam/phone khali hota hai |
| Extension juda nahi | `chrome://extensions` mein Reload, phir Apply page par F5. Tab bhi nahi to **Reconnect extension** |
| Job "Needs you" par hai | Wajah padhein. Tab band ho gaya ho to **Fill in again** dabayein |
| "No application form was found" | Job shayad band ho chuki hai. Chhod dein |
| Subah nayi jobs nahi aayi | App chalu tha? 100 jobs pehle se intezaar mein hain? **Find jobs** se khud bhi dhoondh sakte hain |
| Email nahi gaya | Draft par error padhein, Sent folder dekhein. Gmail app password badla ho to `.env` mein naya daalein |
| AI jawab nahi likh raha | `npm run check:keys` chalayein. Yeh paid model se ek chhota test karta hai |
| `.env` badla par asar nahi | App band karke `start.cmd` se dobara chalayein |

API ke errors `.data\api.log` mein hote hain, aur baaki "Job Agent" windows mein.

## App andar se kaise bana hai

```
Web page (3000) ──┐
                  ├─> API (4000) ──> PostgreSQL (55432)
Chrome extension ─┘       │                 ^
                          v                 │
                   Redis (56379) ──> Worker ┴─> job sites, OpenRouter
```

| Folder | Kya hai |
|---|---|
| `apps/web` | Pages (Next.js) |
| `apps/api` | Server: login, approval, limits, email bhejna (Fastify) |
| `apps/worker` | Background kaam: search, match, AI (BullMQ) |
| `apps/extension` | Chrome extension jo form bharta hai |
| `packages/core` | Asli logic: job sources, matching, AI, form ke jawab |
| `packages/db` | Database tables aur migrations (Prisma) |
| `scripts` | Test aur check karne ke scripts |

Kuch badalna ho to:

| Kya badalna hai | File |
|---|---|
| Kaunsi companies search hon | `packages/core/src/role.ts` |
| Roz ki application aur email limit | `apps/api/src/limits.ts` |
| Subah ka samay, drafts ki ginti | `apps/worker/src/hunt.ts` |
| Form ke aam sawaalon ke jawab | `packages/core/src/standard-answers.ts` |
| Email kaise likha jaaye | `packages/core/src/outreach.ts` |

## Settings (.env)

| Naam | Kis kaam ka |
|---|---|
| `OPENROUTER_API_KEY` | AI |
| `OPENROUTER_FREE_MODELS` | Pehle aazmaye jaane wale free models. Line na ho to app ke apne chune hue chalte hain |
| `OPENROUTER_MODEL` | Paid model. Khali ho to default |
| `CLOUDINARY_URL` | Resume ki file |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google se login |
| `SMTP_URL`, `MAIL_FROM` | Gmail se email. `MAIL_FROM` wahi address ho jisse aap login karte hain |
| `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` | Zaroori nahi. Khali chhod dein |

Database, port aur server ke baaki settings `.env.example` mein samjhaye gaye hain.

## Badlav ke baad check karna

Database chalu hona chahiye. Aakhri command se pehle api, worker aur web windows band karein, kyunki test ko wahi ports chahiye.

```bash
npm run typecheck
npm test
npm run build
npm run test:e2e
```

`test:e2e` nakli company aur nakli mail server par poora flow chalata hai. Isse kisi asli company ko kuch nahi jaata.
