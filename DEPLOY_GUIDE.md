# 🚀 دليل النشر السريع - Dalil على Vercel

## ⚡ الطريقة الأسهل: Vercel CLI (بدون GitHub)

### 1. ثبت Vercel CLI
```bash
npm i -g vercel
```

### 2. سجل الدخول
```bash
vercel login
```
- اختر "Continue with GitHub" أو "Continue with Email"
- اتبع التعليمات في المتصفح

### 3. انشر المشروع
```bash
cd dalil-deploy
vercel --prod
```
- سيطرح أسئلة بسيطة: اضغط Enter للافتراضيات
- **Project name**: `dalil` (أو أي اسم)
- **Directory**: `./` (المجلد الحالي)

### 4. تم! 🎉
ستحصل على رابط مثل: `https://dalil-xxx.vercel.app`

---

## 🔗 الطريقة البديلة: عبر GitHub (موصى بها للتحديثات المستقبلية)

### 1. أنشئ مستودع جديد على GitHub
- اذهب إلى github.com/new
- اسم المستودع: `dalil`
- اجعله **Public** (مجاني على Vercel)
- لا تهيئ بـ README

### 2. ارفع الكود
```bash
cd dalil-deploy
git init
git add .
git commit -m "Dalil - Iraqi City Guide"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/dalil.git
git push -u origin main
```

### 3. اربط مع Vercel
1. اذهب إلى [vercel.com](https://vercel.com) → سجل دخول بـ GitHub
2. **Add New Project** → اختر `dalil` → **Deploy**
3. انتظر البناء (2-3 دقائق)

### 4. التحديثات المستقبلية
```bash
git add .
git commit -m "تحديث..."
git push
```
→ Vercel سينشر تلقائياً!

---

## ✅ ما يتضمنه المشروع (جاهز للنشر)

| الميزة | الحالة |
|----------|--------|
| Next.js 15 App Router | ✅ |
| TypeScript | ✅ |
| Tailwind CSS v4 | ✅ |
| SQLite مدمج (node:sqlite) | ✅ |
| API Routes (Places, Reviews, Fuel, Favorites) | ✅ |
| خريطة تفاعلية | ✅ |
| ثنائي اللغة (عربي/إنجليزي RTL/LTR) | ✅ |
| **رقم الهاتف 07706011687 في التذييل** | ✅ |
| **6 أسواق بغداد جديدة** | ✅ |

---

## 🌐 المتغيرات البيئية (اختيارية)
لا حاجة لمتغيرات بيئية - المشروع يعمل فوراً بقاعدة بيانات SQLite محلية.

---

## 📱 اختبار محلي قبل النشر
```bash
cd dalil-deploy
npm install
npm run dev
```
افتح: http://localhost:3000

---

## 🆘 مشاكل شائعة وحلولها

| المشكلة | الحل |
|----------|-------|
| `vercel: command not found` | `npm i -g vercel` ثم أعد المحاولة |
| خطأ في الصلاحيات (PowerShell) | استخدم **Command Prompt (cmd.exe)** |
| البناء يفشل | تأكد من Node.js 18+ : `node --version` |
| قاعدة البيانات لا تعمل | Vercel يدعم `node:sqlite` في Serverless Functions |

---

**جاهز للنشر!** 🎉 المجلد `dalil-deploy` يحتوي على كل شيء.
