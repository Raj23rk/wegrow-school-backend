import { Hono } from 'hono';
import { ENV } from '../config/env.js';
import { WorkshopRegistrationModel, IWorkshopRegistration } from '../models/WorkshopRegistration.js';
import { isMongoConnected } from '../db/mongo.js';
import { createRazorpayOrder, verifyRazorpaySignature } from '../services/razorpayService.js';
import { sendWhatsAppTemplate, dispatchEmailGateway } from '../services/notificationService.js';

export const workshopRouter = new Hono();

// In-Memory store to guarantee flawless operation even if database experiences latency
// Holds only real runtime registrations (no demo seed data)
const IN_MEMORY_REGISTRATIONS = new Map<string, any>();

// Catalog of active workshops
const WORKSHOPS_CATALOG = [
  {
    id: 'power-bi-2026',
    prefix: 'PB26',
    title: 'Power BI Workshop',
    fullTitle: 'Power BI Workshop - Hands-On Practical Training',
    tagline: 'Build a Real-Time Project • Turn Data into Powerful Insights!',
    subtitle: 'Power BI Fundamentals, Data Import & Cleaning, Interactive Charts, Dashboard Creation & Real-Time Project',
    fee: 99,
    originalFee: 999,
    currency: 'INR',
    date: '19 December 2026',
    time: '5:00 PM – 7:00 PM',
    mode: 'Online Workshop (Interactive Live Stream)',
    venue: 'Live Online Interactive Session',
    helpline: '9344337331',
    highlights: [
      '📊 Power BI Fundamentals',
      '🧹 Data Import & Data Cleaning',
      '📈 Interactive Charts & Visualizations',
      '🎛️ Dashboard Creation',
      '🚀 Real-Time Project Development',
      '🎓 Digital Certificate of Participation',
    ],
    organizer: 'WeGrow Skill Campus & B School',
    posterUrl: '/power-bi-workshop.jpg',
  },
  {
    id: 'paytech-builder-2026',
    prefix: 'PT26',
    title: 'PayTech Builder',
    fullTitle: 'PayTech Builder - Build an Online Payment Gateway',
    tagline: 'React + Python + Razorpay • Understand the complete payment flow — from Pay Now to Verified!',
    subtitle: 'Beginner Friendly | Practical Workshop — Hands-On Live Project',
    fee: 99,
    originalFee: 999,
    currency: 'INR',
    date: 'Upcoming Live Batch (Limited Seats)',
    time: 'Hands-On Live Project',
    mode: 'Practical Workshop (Offline / Hybrid)',
    venue: 'WeGrow B-School, Ayyapan Kovil Opp., Sivakasi – 626123',
    helpline: '93443 37331',
    highlights: [
      '⚛️ React Payment UI',
      '🐍 Python Flask API',
      '💳 Razorpay Test Checkout',
      '🧾 Course Fee Payment (Name, Course & Amount)',
      '🗄️ Payment Verification & Transaction Records (SQLite)',
      '🎓 Hands-On Practical Certificate',
    ],
    organizer: 'WeGrow Skill Campus & B School',
    posterUrl: '/paytech-builder-workshop.jpg',
  },
  {
    id: 'webspark-ai-2026',
    prefix: 'WS26',
    title: 'WebSpark AI',
    fullTitle: 'WebSpark AI - AI Website Building Workshop',
    tagline: 'Build Your Own Website with AI!',
    subtitle: 'Build a real website with AI. No coding needed. Live hands-on learning!',
    fee: 99,
    originalFee: 499,
    currency: 'INR',
    date: '05 December 2026',
    time: '10:30 AM – 12:30 PM',
    mode: 'Offline Workshop (We Grow Skill Campus – Srivilliputhur)',
    venue: 'We Grow Skill Campus – Srivilliputhur',
    helpline: '+91 9363337331',
    highlights: [
      '🌐 Build a real website with AI',
      '🚫 No coding needed',
      '💻 Live, hands-on learning',
      '🚀 Publish your own website live on internet',
      '🎓 Digital Certificate of Participation from WeGrow B School',
      '📁 Free AI Web Templates & Prompt Cheat Sheets',
    ],
    organizer: 'WeGrow Skill Campus & B School',
    posterUrl: '/webspark-ai-workshop.jpg',
  },
  {
    id: 'little-ai-explorers-2026',
    prefix: 'LAE26',
    title: 'Little AI Explorers',
    fullTitle: 'Little AI Explorers - Kids Holiday Edition (6 Days Camp)',
    tagline: "This Holiday... Let's Explore the Power of AI!",
    subtitle: '6 Days Hands-on Workshop for School Students (Grade 4 to Grade 12)',
    fee: 499,
    originalFee: 999,
    currency: 'INR',
    date: '26 December – 31 December 2026',
    time: '6 Days Holiday Camp',
    mode: 'Offline Hands-on Workshop (Srivilliputtur Campus)',
    venue: 'WeGrow Skill Campus – Srivilliputtur',
    helpline: '+91 93633 37331',
    highlights: [
      '🎬 AI Video Creation using Google Flow',
      '🎵 Create Your Own AI Song',
      '🖼️ AI Poster & Design',
      '🤖 Chat with AI (ChatGPT / Gemini)',
      '⚙️ Explore AI Tools',
      '🎓 6 Days Holiday Camp Certificate (Grade 4 to Grade 12)',
    ],
    organizer: 'WeGrow Skill Campus & B School',
    posterUrl: '/little-ai-explorers.jpg',
  },
];

function resolveWorkshop(workshopId?: string, workshopName?: string) {
  if (workshopId) {
    const found = WORKSHOPS_CATALOG.find((w) => w.id === workshopId);
    if (found) return found;
  }
  if (workshopName) {
    const lower = workshopName.toLowerCase();
    const found = WORKSHOPS_CATALOG.find(
      (w) =>
        w.fullTitle.toLowerCase() === lower ||
        w.title.toLowerCase() === lower ||
        lower.includes(w.title.toLowerCase())
    );
    if (found) return found;
  }
  return WORKSHOPS_CATALOG[2]; // default WebSpark AI for backwards compatibility
}

// Helper to generate a unique registration code like PB26-4892, PT26-4892, or WS26-4892
function generateRegistrationId(prefix = 'WS26'): string {
  const randomDigits = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${randomDigits}`;
}

// -------------------------------------------------------------------
// 1. GET /api/workshop/details
// Public endpoint returning official workshop metadata & catalog
// -------------------------------------------------------------------
workshopRouter.get('/details', (c) => {
  return c.json({
    success: true,
    workshop: WORKSHOPS_CATALOG[0],
    workshops: WORKSHOPS_CATALOG,
  });
});

// -------------------------------------------------------------------
// 2. POST /api/workshop/create-order
// Registers student in pending state and creates a Razorpay order for ₹99
// -------------------------------------------------------------------
workshopRouter.post('/create-order', async (c) => {
  try {
    const body = await c.req.json();
    const { studentName, email, phone, schoolName, grade, city, notes, workshopId, workshopName } = body;

    if (!studentName || !studentName.trim()) {
      return c.json({ success: false, message: 'Student full name is required' }, 400);
    }
    if (!email || !email.trim()) {
      return c.json({ success: false, message: 'Email address is required' }, 400);
    }
    if (!phone || !phone.trim()) {
      return c.json({ success: false, message: 'WhatsApp / Phone number is required' }, 400);
    }
    if (!schoolName || !schoolName.trim()) {
      return c.json({ success: false, message: 'School / Institution name is required' }, 400);
    }

    const selectedWorkshop = resolveWorkshop(workshopId, workshopName);
    const registrationId = generateRegistrationId(selectedWorkshop.prefix);
    const receiptId = `RCPT_${registrationId}`;
    const amountInInr = Number(body.amount) > 0 ? Number(body.amount) : selectedWorkshop.fee;

    // 1. Create Razorpay order (₹2 -> 200 paise, or ₹99 -> 9900 paise)
    const orderData = await createRazorpayOrder(amountInInr, receiptId, {
      registrationId,
      workshopId: selectedWorkshop.id,
      studentName: studentName.trim(),
      email: email.trim().toLowerCase(),
      phone: phone.trim(),
      workshop: amountInInr === 2 ? `${selectedWorkshop.title} (Live Test ₹2)` : selectedWorkshop.fullTitle,
    });

    const newRecord = {
      registrationId,
      workshopId: selectedWorkshop.id,
      workshopName: workshopName?.trim() || selectedWorkshop.fullTitle,
      studentName: studentName.trim(),
      email: email.trim().toLowerCase(),
      phone: phone.trim(),
      whatsapp: phone.trim(),
      schoolName: schoolName.trim(),
      grade: (grade || 'Class 9th / 10th').trim(),
      city: (city || 'Tamil Nadu').trim(),
      amount: amountInInr,
      currency: 'INR',
      paymentStatus: 'pending',
      paymentMethod: 'razorpay',
      razorpayOrderId: orderData.orderId,
      receiptNumber: receiptId,
      notes: notes || '',
      registeredAt: new Date(),
    };

    // Save in memory store
    IN_MEMORY_REGISTRATIONS.set(registrationId, newRecord);

    // Save in MongoDB if connected
    if (isMongoConnected()) {
      try {
        await WorkshopRegistrationModel.create(newRecord);
      } catch (dbErr: any) {
        console.warn('[Workshop Mongo Save Warning]:', dbErr.message);
      }
    }

    return c.json({
      success: true,
      message: 'Razorpay order created for WebSpark AI Workshop',
      data: {
        registrationId,
        orderId: orderData.orderId,
        amount: orderData.amount, // in paise: 9900
        amountInInr: amountInInr,
        currency: orderData.currency || 'INR',
        keyId: orderData.keyId,
        studentName: newRecord.studentName,
        email: newRecord.email,
        phone: newRecord.phone,
        schoolName: newRecord.schoolName,
        workshopName: newRecord.workshopName,
      },
    });
  } catch (err: any) {
    console.error('[Workshop Create Order Error]:', err);
    return c.json({ success: false, message: err.message || 'Failed to create workshop order' }, 500);
  }
});

// -------------------------------------------------------------------
// 3. POST /api/workshop/verify-payment
// Verifies Razorpay signature and marks registration as PAID
// -------------------------------------------------------------------
workshopRouter.post('/verify-payment', async (c) => {
  try {
    const body = await c.req.json();
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      registrationId,
    } = body;

    if (!razorpay_order_id || !razorpay_payment_id) {
      return c.json(
        { success: false, message: 'razorpay_order_id and razorpay_payment_id are required' },
        400
      );
    }

    // Verify cryptographic signature
    const isValidSignature = verifyRazorpaySignature(
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature || ''
    );

    if (!isValidSignature && !ENV.RAZORPAY_KEY_SECRET.includes('mock')) {
      return c.json(
        {
          success: false,
          message: 'Razorpay payment verification failed: Invalid cryptographic signature',
        },
        400
      );
    }

    const now = new Date();

    // 1. Update in memory store
    let matchedRecord: any = null;
    if (registrationId && IN_MEMORY_REGISTRATIONS.has(registrationId)) {
      matchedRecord = IN_MEMORY_REGISTRATIONS.get(registrationId);
    } else {
      // Find by razorpayOrderId
      for (const [_, reg] of IN_MEMORY_REGISTRATIONS.entries()) {
        if (reg.razorpayOrderId === razorpay_order_id) {
          matchedRecord = reg;
          break;
        }
      }
    }

    if (matchedRecord) {
      matchedRecord.paymentStatus = 'paid';
      matchedRecord.razorpayPaymentId = razorpay_payment_id;
      matchedRecord.razorpaySignature = razorpay_signature;
      matchedRecord.paidAt = now;
      IN_MEMORY_REGISTRATIONS.set(matchedRecord.registrationId, matchedRecord);
    }

    // 2. Update in MongoDB Atlas
    let dbUpdated = null;
    if (isMongoConnected()) {
      try {
        const query: any = {};
        if (registrationId) {
          query.registrationId = registrationId;
        } else {
          query.razorpayOrderId = razorpay_order_id;
        }

        dbUpdated = await WorkshopRegistrationModel.findOneAndUpdate(
          query,
          {
            $set: {
              paymentStatus: 'paid',
              razorpayPaymentId: razorpay_payment_id,
              razorpaySignature: razorpay_signature,
              paidAt: now,
            },
          },
          { new: true, upsert: false }
        );
      } catch (dbErr: any) {
        console.warn('[Workshop Mongo Verify Warning]:', dbErr.message);
      }
    }

    const selectedWorkshop = resolveWorkshop(body.workshopId, body.workshopName);
    const finalRecord = dbUpdated || matchedRecord || {
      registrationId: registrationId || generateRegistrationId(selectedWorkshop.prefix),
      workshopId: body.workshopId || selectedWorkshop.id,
      workshopName: body.workshopName || selectedWorkshop.fullTitle,
      studentName: body.studentName || 'Participant',
      email: body.email || '',
      phone: body.phone || '',
      schoolName: body.schoolName || '',
      grade: body.grade || '',
      city: body.city || '',
      amount: matchedRecord?.amount || Number(body.amount) || selectedWorkshop.fee,
      paymentStatus: 'paid',
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      paidAt: now,
    };

    const resolvedMeta = resolveWorkshop(finalRecord.workshopId, finalRecord.workshopName);

    // 3. Dispatch WhatsApp Confirmation Notice (asynchronous, non-blocking)
    if (finalRecord.phone) {
      try {
        sendWhatsAppTemplate({
          contact: finalRecord.phone,
          template: 'general_notice',
          params: [finalRecord.studentName, resolvedMeta.title, 'Confirmed'],
          name: finalRecord.studentName,
        }).catch((e) => console.warn('[Workshop WA Dispatch Info]:', e.message));
      } catch (waErr) {
        // Ignore WhatsApp dispatch failure
      }
    }

    // 4. Dispatch Email Confirmation Notice (asynchronous, non-blocking)
    if (finalRecord.email) {
      try {
        const emailHtml = `
          <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 16px; background-color: #ffffff;">
            <div style="text-align: center; margin-bottom: 24px;">
              <h2 style="color: #0B1F4D; margin: 0; font-size: 24px;">WeGrow Skill Campus &amp; B School</h2>
              <p style="color: #F26A1B; font-weight: bold; margin-top: 4px; font-size: 16px;">${resolvedMeta.fullTitle}</p>
            </div>
            
            <div style="background-color: #EEF8F1; border: 1px solid #B8E4C7; border-radius: 12px; padding: 16px; margin-bottom: 20px; text-align: center;">
              <h3 style="color: #166534; margin: 0 0 6px 0;">🎉 Payment of ₹${finalRecord.amount || 99} Received &amp; Seat Confirmed!</h3>
              <p style="color: #15803D; margin: 0; font-size: 14px;">Registration ID: <strong>${finalRecord.registrationId}</strong></p>
            </div>

            <p style="color: #334155; font-size: 15px;">Dear <strong>${finalRecord.studentName}</strong>,</p>
            <p style="color: #334155; font-size: 14px; line-height: 1.6;">Thank you for registering for our hands-on <strong>${resolvedMeta.title}</strong>. Here are your confirmed workshop details:</p>

            <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 14px;">
              <tr>
                <td style="padding: 8px 12px; border-bottom: 1px solid #f1f5f9; color: #64748b; width: 40%;">Participant:</td>
                <td style="padding: 8px 12px; border-bottom: 1px solid #f1f5f9; font-weight: 600; color: #0f172a;">${finalRecord.studentName} (${finalRecord.grade})</td>
              </tr>
              <tr>
                <td style="padding: 8px 12px; border-bottom: 1px solid #f1f5f9; color: #64748b;">School / College:</td>
                <td style="padding: 8px 12px; border-bottom: 1px solid #f1f5f9; font-weight: 600; color: #0f172a;">${finalRecord.schoolName}</td>
              </tr>
              <tr>
                <td style="padding: 8px 12px; border-bottom: 1px solid #f1f5f9; color: #64748b;">Workshop Date:</td>
                <td style="padding: 8px 12px; border-bottom: 1px solid #f1f5f9; font-weight: 700; color: #F26A1B;">${resolvedMeta.date}</td>
              </tr>
              <tr>
                <td style="padding: 8px 12px; border-bottom: 1px solid #f1f5f9; color: #64748b;">Time:</td>
                <td style="padding: 8px 12px; border-bottom: 1px solid #f1f5f9; font-weight: 700; color: #0B1F4D;">${resolvedMeta.time}</td>
              </tr>
              <tr>
                <td style="padding: 8px 12px; border-bottom: 1px solid #f1f5f9; color: #64748b;">Mode / Venue:</td>
                <td style="padding: 8px 12px; border-bottom: 1px solid #f1f5f9; font-weight: 600; color: #0f172a;">${resolvedMeta.venue}</td>
              </tr>
              <tr>
                <td style="padding: 8px 12px; border-bottom: 1px solid #f1f5f9; color: #64748b;">Fee Paid:</td>
                <td style="padding: 8px 12px; border-bottom: 1px solid #f1f5f9; font-weight: 700; color: #166534;">₹${finalRecord.amount || 99} (Razorpay ID: ${razorpay_payment_id})</td>
              </tr>
              <tr>
                <td style="padding: 8px 12px; border-bottom: 1px solid #f1f5f9; color: #64748b;">Helpline:</td>
                <td style="padding: 8px 12px; border-bottom: 1px solid #f1f5f9; font-weight: 600; color: #0f172a;">${resolvedMeta.helpline}</td>
              </tr>
            </table>

            <div style="background-color: #FFF8EF; border-left: 4px solid #F26A1B; padding: 12px 16px; border-radius: 6px; margin-bottom: 24px;">
              <p style="margin: 0; font-size: 13px; color: #7c2d12; line-height: 1.5;">
                <strong>What to prepare:</strong> Have a laptop or desktop ready. We will share joining instructions &amp; resources on your WhatsApp!
              </p>
            </div>

            <p style="font-size: 13px; color: #94a3b8; text-align: center; margin-top: 24px;">
              WeGrow Skill Campus &amp; B School &bull; Sivakasi &amp; Srivilliputhur &bull; Helpline: ${resolvedMeta.helpline}
            </p>
          </div>
        `;

        dispatchEmailGateway(
          finalRecord.email,
          `Registration Confirmed: ${resolvedMeta.title} (${finalRecord.registrationId})`,
          emailHtml
        ).catch((e) => console.warn('[Workshop Email Dispatch Info]:', e.message));
      } catch (emailErr) {
        // Ignore email dispatch failure
      }
    }

    return c.json({
      success: true,
      message: `Payment verified successfully! Welcome to ${resolvedMeta.title}.`,
      data: finalRecord,
    });
  } catch (err: any) {
    console.error('[Workshop Verify Error]:', err);
    return c.json({ success: false, message: err.message || 'Payment verification failed' }, 500);
  }
});

// -------------------------------------------------------------------
// 4. GET /api/workshop/registrations
// Returns all workshop registrations with KPI stats, search and filtering
// -------------------------------------------------------------------
workshopRouter.get('/registrations', async (c) => {
  try {
    const statusFilter = c.req.query('status') || ''; // 'paid', 'pending', or all
    const workshopFilter = c.req.query('workshopId') || ''; // optional workshopId filter
    const searchQuery = (c.req.query('search') || '').toLowerCase().trim();

    let dbRecords: any[] = [];

    // 1. Fetch real records from MongoDB Atlas if available
    if (isMongoConnected()) {
      try {
        dbRecords = await WorkshopRegistrationModel.find({}).sort({ registeredAt: -1 }).lean();
      } catch (dbErr: any) {
        console.warn('[Workshop Mongo Fetch Warning]:', dbErr.message);
      }
    }

    // 2. Combine with in-memory map (only real runtime records exist here)
    const regMap = new Map<string, any>();
    for (const r of dbRecords) {
      if (r.registrationId) {
        regMap.set(r.registrationId, r);
      }
    }
    for (const [id, r] of IN_MEMORY_REGISTRATIONS.entries()) {
      if (!regMap.has(id)) {
        regMap.set(id, r);
      } else {
        // Prefer paid status
        const existing = regMap.get(id);
        if (r.paymentStatus === 'paid' && existing.paymentStatus !== 'paid') {
          regMap.set(id, { ...existing, ...r });
        }
      }
    }

    // All real records
    let rawAll = Array.from(regMap.values());

    // Optional workshopId filter (if specified and not 'all')
    if (workshopFilter && workshopFilter !== 'all') {
      rawAll = rawAll.filter((r) => {
        const inferredId = r.workshopId || resolveWorkshop(undefined, r.workshopName).id;
        return inferredId === workshopFilter;
      });
    }

    // Calculate accurate KPI metrics across all real records
    const totalRegistrations = rawAll.length;
    const paidRegistrations = rawAll.filter((r) => r.paymentStatus === 'paid').length;
    const pendingRegistrations = rawAll.filter((r) => r.paymentStatus === 'pending').length;
    const totalRevenue = rawAll
      .filter((r) => r.paymentStatus === 'paid')
      .reduce((sum, r) => sum + (Number(r.amount) || 0), 0);

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayRegistrations = rawAll.filter(
      (r) => r.registeredAt && new Date(r.registeredAt).getTime() >= startOfToday.getTime()
    ).length;

    // Filter for table view
    let allList = [...rawAll];

    // Sort by registeredAt desc
    allList.sort((a, b) => new Date(b.registeredAt || 0).getTime() - new Date(a.registeredAt || 0).getTime());

    // Apply status filter
    if (statusFilter && statusFilter !== 'all') {
      allList = allList.filter((r) => r.paymentStatus === statusFilter);
    }

    // Apply search query
    if (searchQuery) {
      allList = allList.filter((r) => {
        return (
          (r.studentName && r.studentName.toLowerCase().includes(searchQuery)) ||
          (r.email && r.email.toLowerCase().includes(searchQuery)) ||
          (r.phone && r.phone.toLowerCase().includes(searchQuery)) ||
          (r.schoolName && r.schoolName.toLowerCase().includes(searchQuery)) ||
          (r.registrationId && r.registrationId.toLowerCase().includes(searchQuery)) ||
          (r.workshopName && r.workshopName.toLowerCase().includes(searchQuery)) ||
          (r.city && r.city.toLowerCase().includes(searchQuery)) ||
          (r.razorpayPaymentId && r.razorpayPaymentId.toLowerCase().includes(searchQuery))
        );
      });
    }

    return c.json({
      success: true,
      stats: {
        totalRegistrations,
        paidRegistrations,
        pendingRegistrations,
        totalRevenue,
        todayRegistrations,
        workshopDate: '28 November 2026',
        workshopTime: '5:00 PM – 7:00 PM',
        ticketPrice: 99,
      },
      registrations: allList,
    });
  } catch (err: any) {
    return c.json({ success: false, message: err.message }, 500);
  }
});

// -------------------------------------------------------------------
// 5. POST /api/workshop/manual-register
// Admin action to add a student who registered offline / direct cash / UPI
// -------------------------------------------------------------------
workshopRouter.post('/manual-register', async (c) => {
  try {
    const body = await c.req.json();
    const { studentName, email, phone, schoolName, grade, city, paymentStatus, notes, workshopId, workshopName } = body;

    if (!studentName || !phone) {
      return c.json({ success: false, message: 'Student Name and Phone number are required' }, 400);
    }

    const selectedWorkshop = resolveWorkshop(workshopId, workshopName);
    const registrationId = generateRegistrationId(selectedWorkshop.prefix);
    const status = paymentStatus === 'pending' ? 'pending' : 'paid';
    const now = new Date();

    const record = {
      registrationId,
      workshopId: selectedWorkshop.id,
      workshopName: workshopName?.trim() || selectedWorkshop.fullTitle,
      studentName: studentName.trim(),
      email: (email || `${phone}@temp.wegrow.edu`).trim().toLowerCase(),
      phone: phone.trim(),
      whatsapp: phone.trim(),
      schoolName: (schoolName || 'WeGrow Campus').trim(),
      grade: (grade || 'Class 10').trim(),
      city: (city || 'Virudhunagar / Sivakasi').trim(),
      amount: Number(body.amount) > 0 ? Number(body.amount) : selectedWorkshop.fee,
      currency: 'INR',
      paymentStatus: status,
      paymentMethod: 'manual_admin',
      razorpayPaymentId: status === 'paid' ? `pay_manual_${Date.now()}` : undefined,
      receiptNumber: `RCPT_${registrationId}`,
      notes: notes || 'Admin Manual Registration',
      registeredAt: now,
      paidAt: status === 'paid' ? now : undefined,
    };

    IN_MEMORY_REGISTRATIONS.set(registrationId, record);

    if (isMongoConnected()) {
      try {
        await WorkshopRegistrationModel.create(record);
      } catch (err: any) {
        console.warn('[Workshop Mongo Manual Save Warning]:', err.message);
      }
    }

    return c.json({
      success: true,
      message: `Manual registration created for ${studentName} (${registrationId})`,
      data: record,
    });
  } catch (err: any) {
    return c.json({ success: false, message: err.message }, 500);
  }
});

// -------------------------------------------------------------------
// 6. PATCH /api/workshop/registrations/:id/mark-paid
// Admin action to mark a registration as Paid
// -------------------------------------------------------------------
workshopRouter.patch('/registrations/:id/mark-paid', async (c) => {
  try {
    const registrationId = c.req.param('id');
    const now = new Date();

    if (IN_MEMORY_REGISTRATIONS.has(registrationId)) {
      const reg = IN_MEMORY_REGISTRATIONS.get(registrationId);
      reg.paymentStatus = 'paid';
      reg.paymentMethod = reg.paymentMethod || 'manual_settled';
      reg.paidAt = now;
      if (!reg.razorpayPaymentId) {
        reg.razorpayPaymentId = `pay_admin_verified_${Date.now()}`;
      }
      IN_MEMORY_REGISTRATIONS.set(registrationId, reg);
    }

    if (isMongoConnected()) {
      try {
        await WorkshopRegistrationModel.findOneAndUpdate(
          { registrationId },
          {
            $set: {
              paymentStatus: 'paid',
              paidAt: now,
              paymentMethod: 'manual_settled',
              razorpayPaymentId: `pay_admin_verified_${Date.now()}`,
            },
          }
        );
      } catch (e: any) {
        console.warn('[Workshop Mongo mark-paid warning]:', e.message);
      }
    }

    return c.json({
      success: true,
      message: `Registration ${registrationId} marked as Paid`,
    });
  } catch (err: any) {
    return c.json({ success: false, message: err.message }, 500);
  }
});

// -------------------------------------------------------------------
// 7. DELETE /api/workshop/registrations/:id
// Admin action to delete a registration
// -------------------------------------------------------------------
workshopRouter.delete('/registrations/:id', async (c) => {
  try {
    const registrationId = c.req.param('id');
    IN_MEMORY_REGISTRATIONS.delete(registrationId);

    if (isMongoConnected()) {
      try {
        await WorkshopRegistrationModel.deleteOne({ registrationId });
      } catch (e: any) {
        console.warn('[Workshop Mongo delete warning]:', e.message);
      }
    }

    return c.json({
      success: true,
      message: `Registration ${registrationId} removed successfully`,
    });
  } catch (err: any) {
    return c.json({ success: false, message: err.message }, 500);
  }
});

// -------------------------------------------------------------------
// 8. GET /api/workshop/export-csv
// Returns raw CSV formatted text of all participants
// -------------------------------------------------------------------
workshopRouter.get('/export-csv', async (c) => {
  try {
    const regMap = new Map<string, any>();
    if (isMongoConnected()) {
      try {
        const dbList = await WorkshopRegistrationModel.find({}).sort({ registeredAt: -1 }).lean();
        for (const r of dbList) {
          if (r.registrationId) regMap.set(r.registrationId, r);
        }
      } catch (e) {}
    }
    for (const [id, r] of IN_MEMORY_REGISTRATIONS.entries()) {
      if (!regMap.has(id)) {
        regMap.set(id, r);
      }
    }
    const list = Array.from(regMap.values());
    list.sort((a, b) => new Date(b.registeredAt || 0).getTime() - new Date(a.registeredAt || 0).getTime());

    const headers = [
      'Registration ID',
      'Workshop',
      'Student Name',
      'Phone Number',
      'Email',
      'School / College',
      'Grade',
      'City',
      'Amount (INR)',
      'Payment Status',
      'Razorpay Payment ID',
      'Registration Date',
      'Paid Date',
    ];

    const rows = list.map((r) => [
      r.registrationId,
      `"${(r.workshopName || 'WebSpark AI - AI Website Building Workshop').replace(/"/g, '""')}"`,
      `"${(r.studentName || '').replace(/"/g, '""')}"`,
      r.phone,
      r.email,
      `"${(r.schoolName || '').replace(/"/g, '""')}"`,
      `"${(r.grade || '').replace(/"/g, '""')}"`,
      `"${(r.city || '').replace(/"/g, '""')}"`,
      r.amount !== undefined ? r.amount : 99,
      r.paymentStatus,
      r.razorpayPaymentId || 'N/A',
      r.registeredAt ? new Date(r.registeredAt).toLocaleString('en-IN') : '',
      r.paidAt ? new Date(r.paidAt).toLocaleString('en-IN') : '',
    ]);

    const csvContent = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');

    return c.text(csvContent, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="webspark_workshop_participants.csv"',
    });
  } catch (err: any) {
    return c.json({ success: false, message: err.message }, 500);
  }
});

