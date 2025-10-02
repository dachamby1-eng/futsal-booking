const bcrypt = require('bcryptjs');
const password = 'admin123'; // เปลี่ยนเป็นรหัสที่คุณต้องการ
const hash = bcrypt.hashSync(password, 10);
console.log('แฮชรหัสผ่าน:', hash);