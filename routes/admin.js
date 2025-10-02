const express = require('express');
const pool = require('../config/db');
const router = express.Router();

// Middleware ตรวจสอบแอดมิน
const adminOnly = (req, res, next) => {
  if (!req.session.user || req.session.user.role !== 'admin') {
    return res.redirect('/login');
  }
  next();
};

// แดชบอร์ดแอดมิน
router.get('/dashboard', adminOnly, (req, res) => {
  res.render('admin/dashboard', { 
    title: 'แดชบอร์ดแอดมิน'
  });
});

// จัดการลูกค้า
router.get('/customers', adminOnly, async (req, res) => {
  const [customers] = await pool.execute('SELECT * FROM customers ORDER BY customer_id DESC');
  res.render('admin/customers', { title: 'จัดการลูกค้า', customers });
});

router.post('/customers/delete/:id', adminOnly, async (req, res) => {
  await pool.execute('DELETE FROM customers WHERE customer_id = ?', [req.params.id]);
  res.redirect('/admin/customers');
});

// จัดการสนาม
router.get('/fields', adminOnly, async (req, res) => {
  const [fields] = await pool.execute('SELECT * FROM fields ORDER BY field_id');
  res.render('admin/manage-fields', { title: 'จัดการสนาม', fields });
});

router.post('/fields/add', adminOnly, async (req, res) => {
  const { field_name, description, image_url, status, price_per_hour } = req.body;
  await pool.execute(
    'INSERT INTO fields (field_name, description, image_url, status, price_per_hour) VALUES (?, ?, ?, ?, ?)',
    [field_name, description, image_url, status, price_per_hour || 300]
  );
  res.redirect('/admin/fields');
});

router.get('/fields/edit/:id', adminOnly, async (req, res) => {
  const [fields] = await pool.execute('SELECT * FROM fields WHERE field_id = ?', [req.params.id]);
  if (fields.length === 0) return res.redirect('/admin/fields');
  res.render('admin/edit-field', { title: 'แก้ไขสนาม', field: fields[0] });
});

router.post('/fields/edit/:id', adminOnly, async (req, res) => {
  const { field_name, description, image_url, status, price_per_hour } = req.body;
  await pool.execute(
    'UPDATE fields SET field_name = ?, description = ?, image_url = ?, status = ?, price_per_hour = ? WHERE field_id = ?',
    [field_name, description, image_url, status, price_per_hour, req.params.id]
  );
  res.redirect('/admin/fields');
});

router.post('/fields/delete/:id', adminOnly, async (req, res) => {
  await pool.execute('DELETE FROM fields WHERE field_id = ?', [req.params.id]);
  res.redirect('/admin/fields');
});

// จัดการโปรโมชั่น
router.get('/promotions', adminOnly, async (req, res) => {
  const [promos] = await pool.execute('SELECT * FROM promotions ORDER BY start_date DESC');
  res.render('admin/manage-promotions', { title: 'จัดการโปรโมชั่น', promos });
});

router.post('/promotions/add', adminOnly, async (req, res) => {
  const { title, description, discount_percent, start_date, end_date } = req.body;
  await pool.execute(
    'INSERT INTO promotions (title, description, discount_percent, start_date, end_date) VALUES (?, ?, ?, ?, ?)',
    [title, description, discount_percent, start_date, end_date]
  );
  res.redirect('/admin/promotions');
});

router.post('/promotions/delete/:id', adminOnly, async (req, res) => {
  await pool.execute('DELETE FROM promotions WHERE promo_id = ?', [req.params.id]);
  res.redirect('/admin/promotions');
});

router.get('/bookings', adminOnly, async (req, res) => {
  const [bookings] = await pool.execute(`
    SELECT 
      b.booking_id,
      b.customer_id,
      c.username AS customer_name,
      b.field_id,
      f.field_name,
      b.booking_date,
      b.start_time,
      b.end_time,
      b.status,
      p.amount AS final_amount,
      p.payment_status,
      p.payment_proof,
      pr.title AS promo_title
    FROM bookings b
    JOIN customers c ON b.customer_id = c.customer_id
    JOIN fields f ON b.field_id = f.field_id
    LEFT JOIN payments p ON b.booking_id = p.booking_id
    LEFT JOIN promotions pr ON b.promo_id = pr.promo_id
    ORDER BY b.created_at DESC
  `);
  
  // ✅ จัดกลุ่มใน JavaScript
  const groupedBookings = [];
  const bookingMap = {};
  
  bookings.forEach(booking => {
    const key = `${booking.customer_id}-${booking.field_id}-${booking.booking_date}-${booking.status}`;
    
    if (!bookingMap[key]) {
      bookingMap[key] = {
        main_booking_id: booking.booking_id,
        customer_id: booking.customer_id,
        customer_name: booking.customer_name,
        field_id: booking.field_id,
        field_name: booking.field_name,
        booking_date: booking.booking_date,
        status: booking.status,
        final_amount: booking.final_amount,
        payment_status: booking.payment_status,
        payment_proof: booking.payment_proof,
        promo_title: booking.promo_title,
        time_slots: []
      };
      groupedBookings.push(bookingMap[key]);
    }
    
    bookingMap[key].time_slots.push(`${booking.start_time}-${booking.end_time}`);
  });
  
  groupedBookings.forEach(group => {
    group.time_slots = group.time_slots.join(', ');
    group.combined_status = group.status;
  });

  res.render('admin/bookings', { 
    title: 'ตรวจสอบการจอง',
    bookings: groupedBookings
  });
});


// ยืนยันการจอง
router.post('/bookings/confirm/:id', adminOnly, async (req, res) => {
  await pool.execute(`
    UPDATE bookings 
    SET status = 'confirmed' 
    WHERE customer_id = (
      SELECT customer_id FROM (SELECT * FROM bookings) AS tmp WHERE booking_id = ?
    )
    AND field_id = (
      SELECT field_id FROM (SELECT * FROM bookings) AS tmp WHERE booking_id = ?
    )
    AND booking_date = (
      SELECT booking_date FROM (SELECT * FROM bookings) AS tmp WHERE booking_id = ?
    )
  `, [req.params.id, req.params.id, req.params.id]);
  res.redirect('/admin/bookings');
});

// ยกเลิกการจอง
router.post('/bookings/cancel/:id', adminOnly, async (req, res) => {
  await pool.execute(`
    UPDATE bookings 
    SET status = 'cancelled' 
    WHERE customer_id = (
      SELECT customer_id FROM (SELECT * FROM bookings) AS tmp WHERE booking_id = ?
    )
    AND field_id = (
      SELECT field_id FROM (SELECT * FROM bookings) AS tmp WHERE booking_id = ?
    )
    AND booking_date = (
      SELECT booking_date FROM (SELECT * FROM bookings) AS tmp WHERE booking_id = ?
    )
  `, [req.params.id, req.params.id, req.params.id]);
  res.redirect('/admin/bookings');
});

module.exports = router;