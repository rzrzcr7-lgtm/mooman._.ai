# Mooman AI

دستیار گفت‌وگوی فارسی با امکان انتخاب Claude یا OpenAI.

## اجرای محلی

- نیازمند Node.js نسخه ۱۸ یا جدیدتر است.
- فایل `.env.example` را به `.env` کپی کنید.
- کلیدهای API را فقط در `.env` یا بخش Environment Variables هاست قرار دهید.
- اجرا: `npm start`
- آدرس محلی: `http://localhost:3000`

## انتشار روی Render

- مخزن GitHub را به Render متصل کنید و یک Web Service بسازید.
- Runtime: Node
- Build Command: خالی یا `npm install` (وابستگی خارجی لازم نیست)
- Start Command: `npm start`
- Environment Variables: فقط کلیدهای API مورد استفاده را در پنل Render اضافه کنید:
  - `OPENAI_API_KEY`
  - `ANTHROPIC_API_KEY`
  - اختیاری: `OPENAI_MODEL` و `ANTHROPIC_MODEL`

سپس Deploy کنید. کلیدهای API را هرگز در GitHub یا فایل‌های سمت مرورگر قرار ندهید.

## نکته هزینه

هاست رایگان به معنی API رایگان نیست. استفاده از Claude و OpenAI می‌تواند هزینه جداگانه داشته باشد. بدون حداقل یک کلید API معتبر، رابط سایت بالا می‌آید اما ارسال پیام به آن سرویس با پیام تنظیم‌نشدن کلید روبه‌رو می‌شود.
