const express = require('express');
const pool = require('../config/db');
const multer = require('multer');
const path = require('path');
const router = express.Router();

// ตั้งค่า multer
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'public/uploads/');
  },
  filename: (req, file, cb) => {
    cb(null, Date.now() + path.extname(file.originalname));
  }
});

const upload = multer({ 
  storage: storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('อนุญาตเฉพาะรูปภาพเท่านั้น'));
    }
  }
});

const customerOnly = (req, res, next) => {
  if (!req.session.user || req.session.user.role !== 'customer') {
    return res.redirect('/login');
  }
  next();
};

// แดชบอร์ดลูกค้า
router.get('/dashboard', customerOnly, (req, res) => {
  res.render('customer/dashboard', { 
    title: 'แดชบอร์ดลูกค้า',
    user: req.session.user
  });
});

// หน้าจองสนาม
router.get('/book', customerOnly, async (req, res) => {
  const { q = '' } = req.query;
  const today = new Date().toISOString().split('T')[0];
  
  let sqlFields = 'SELECT * FROM fields WHERE status = "available"';
  const paramsFields = [];
  if (q) {
    sqlFields += ' AND (field_name LIKE ? OR description LIKE ?)';
    paramsFields.push(`%${q}%`, `%${q}%`);
  }
  const [fields] = await pool.execute(sqlFields, paramsFields);
  
  const [promotions] = await pool.execute(
    'SELECT * FROM promotions WHERE ? BETWEEN start_date AND end_date',
    [today]
  );
  
  const [bookings] = await pool.execute(`
    SELECT field_id, start_time, end_time 
    FROM bookings 
    WHERE booking_date = ? AND status IN ('pending', 'confirmed')
  `, [today]);
  
  // ✅ สร้าง bookedSlots จาก bookings
  const bookedSlots = {};
  bookings.forEach(booking => {
    if (!bookedSlots[booking.field_id]) {
      bookedSlots[booking.field_id] = [];
    }
    bookedSlots[booking.field_id].push({
      start_time: booking.start_time,
      end_time: booking.end_time
    });
  });

  const timeSlots = [];
  for (let hour = 16; hour < 24; hour++) {
    const start = `${hour.toString().padStart(2, '0')}:00`;
    const end = `${(hour + 1).toString().padStart(2, '0')}:00`;
    timeSlots.push({ start, end });
  }
  
  res.render('customer/book-field', { 
    title: 'จองสนาม',
    fields,
    promotions,
    bookedSlots, // ✅ ตอนนี้มีค่าแล้ว
    timeSlots,
    q
  });

});

// จองสนาม
router.post('/book', customerOnly, async (req, res) => {
  const { field_id, booking_date, selected_slots, promo_id } = req.body;
  const customer_id = req.session.user.id;

  if (!selected_slots || selected_slots.length === 0) {
    return res.status(400).send('กรุณาเลือกอย่างน้อย 1 ช่วงเวลา');
  }

  const [fields] = await pool.execute('SELECT price_per_hour FROM fields WHERE field_id = ?', [field_id]);
  if (fields.length === 0) return res.status(400).send('ไม่พบสนาม');
  const pricePerHour = fields[0].price_per_hour || 300;

  // ✅ คำนวณยอดรวม
  let totalHours = 0;
  selected_slots.forEach(slot => {
    const [start, end] = slot.split('-');
    const startHour = parseInt(start.split(':')[0]);
    const endHour = parseInt(end.split(':')[0]);
    totalHours += (endHour - startHour);
  });
  let totalAmount = totalHours * pricePerHour;

  // ✅ หักส่วนลด
  if (promo_id) {
    const [promos] = await pool.execute('SELECT discount_percent FROM promotions WHERE promo_id = ?', [promo_id]);
    if (promos.length > 0) {
      const discount = totalAmount * (promos[0].discount_percent / 100);
      totalAmount -= discount;
    }
  }

  // ✅ บันทึกการจอง
  const bookingIds = []; // 👈 ประกาศก่อนใช้
  for (const slot of selected_slots) {
    const [start, end] = slot.split('-');
    const [result] = await pool.execute(
      'INSERT INTO bookings (customer_id, field_id, booking_date, start_time, end_time, promo_id) VALUES (?, ?, ?, ?, ?, ?)',
      [customer_id, field_id, booking_date, start, end, promo_id || null]
    );
    bookingIds.push(result.insertId);
  }

  // ✅ บันทึกการชำระเงิน (ใช้ bookingIds[0])
  if (bookingIds.length > 0) {
    await pool.execute(
      'INSERT INTO payments (booking_id, amount, payment_status) VALUES (?, ?, ?)',
      [bookingIds[0], totalAmount, 'pending']
    );
  }

  res.redirect('/customer/my-bookings');
});

// แจ้งชำระเงิน
router.post('/payment/:bookingId', upload.single('payment_proof'), customerOnly, async (req, res) => {
  const paymentProof = req.file ? `/uploads/${req.file.filename}` : null;
  
  if (!paymentProof) {
    return res.status(400).send('กรุณาอัปโหลดสลิป');
  }

  // ✅ อัปเดตสถานะการชำระเงินเป็น "pending"
  await pool.execute(
    'UPDATE payments SET payment_proof = ?, payment_status = "pending" WHERE booking_id = ?',
    [paymentProof, req.params.bookingId]
  );
  
  // ✅ รีไดเรกไปยังหน้าการจอง
  res.redirect('/customer/my-bookings');
});

router.get('/my-bookings', customerOnly, async (req, res) => {
  // ✅ ดึงการจองทุกแถว (ไม่ group)
// ✅ ต้องดึง discount_percent จาก promotions
const [bookings] = await pool.execute(`
  SELECT 
    b.*,
    f.field_name,
    f.price_per_hour,
    p.amount AS total_amount,
    p.payment_status,
    p.payment_proof,
    pr.discount_percent  -- ✅ ต้องมีบรรทัดนี้
  FROM bookings b
  JOIN fields f ON b.field_id = f.field_id
  LEFT JOIN payments p ON b.booking_id = p.booking_id
  LEFT JOIN promotions pr ON b.promo_id = pr.promo_id  -- ✅ JOIN promotions
  WHERE b.customer_id = ?
  ORDER BY b.created_at DESC
`, [req.session.user.id]);
  
  // ✅ จัดกลุ่ม
  const groupedBookings = [];
  const bookingMap = {};
  
bookings.forEach(booking => {
  const key = booking.booking_id;

  if (!bookingMap[key]) {
    bookingMap[key] = {
      main_booking_id: booking.booking_id,
      customer_id: booking.customer_id,
      field_id: booking.field_id,
      field_name: booking.field_name,
      booking_date: booking.booking_date,
      status: booking.status,
      time_slots: [],
      slot_count: 0,
      price_per_hour: booking.price_per_hour || 300, // ✅ กำหนด default
      promo_title: booking.promo_title,
      discount_percent: booking.discount_percent || 0,
      payment_status: booking.payment_status,
      payment_proof: booking.payment_proof,
      total_amount: 0 // เริ่มต้น 0
    };
    groupedBookings.push(bookingMap[key]);
  }

  bookingMap[key].time_slots.push(`${booking.start_time}-${booking.end_time}`);
  bookingMap[key].slot_count += 1;

  // ✅ ถ้า payments.amount มีค่า ใช้แทน หรือคำนวณเอง
  let baseAmount = booking.price_per_hour || 300;
  if (booking.total_amount != null) {
    baseAmount = booking.total_amount;
  }
  
  bookingMap[key].total_amount += baseAmount;
});

// ✅ หลัง group: คำนวณส่วนลด
groupedBookings.forEach(group => {
  if (group.discount_percent && group.discount_percent > 0) {
    group.total_amount = group.total_amount * (1 - group.discount_percent / 100);
  }
});

  
  // ✅ สรุปยอดรวม
groupedBookings.forEach(group => {
  group.time_slots = group.time_slots.join(', ');
  group.combined_status = group.status;
  
  // ✅ ใช้ paid_amount ถ้ามี ไม่งั้นคำนวณใหม่
  if (group.paid_amount != null) {
    group.total_amount = group.paid_amount;
  } else {
    let base = group.slot_count * group.price_per_hour;
    if (group.discount_percent > 0) {
      group.total_amount = base * (1 - group.discount_percent / 100);
    } else {
      group.total_amount = base;
    }
  }
});

  res.render('customer/my-bookings', { 
    title: 'การจองของฉัน',
    bookings: groupedBookings,
    promptpay: {
      number: process.env.PROMPTPAY_NUMBER || '0812345678',
      name: process.env.PROMPTPAY_NAME || 'Futsal Booking'
    }
  });
});


module.exports = router;