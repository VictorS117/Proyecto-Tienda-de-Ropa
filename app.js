const express = require('express');
const session = require('express-session');
const mysql = require('mysql2');
const multer = require('multer'); 
const path = require('path');
const PDFDocument = require('pdfkit'); 
const fs = require('fs');
const nodemailer = require('nodemailer'); 

const app = express();

// --- CONFIGURACIÓN DE NODEMAILER ---
const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: 'victormanuel456.vp@gmail.com', 
        pass: 'gqqd xpjq phzl oaf'        
    }
});

// PRUEBA DE CONEXIÓN AL SERVIDOR DE CORREOS
transporter.verify(function(error, success) {
   if (error) {
        console.log("❌ Error en la configuración de correo:", error);
   } else {
        console.log("✅ El servidor de correos está LISTO.");
   }
});

app.set('view engine', 'ejs');
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(session({
    secret: 'fashion_beauty_secret_key',
    resave: false,
    saveUninitialized: true
}));

// --- VARIABLES GLOBALES PARA LAS VISTAS ---
app.use((req, res, next) => {
    res.locals.loggedin = (req.session && req.session.loggedin) ? true : false;
    res.locals.rol = (req.session && req.session.rol) ? req.session.rol : null;
    res.locals.nombre = (req.session && req.session.nombre) ? req.session.nombre : null;
    res.locals.user_id = (req.session && req.session.user_id) ? req.session.user_id : null;
    res.locals.puntos = (req.session && req.session.puntos) ? req.session.puntos : 0; 
    next();
});

// --- CONFIGURACIÓN DE IMÁGENES ---
const storage = multer.diskStorage({
    destination: function (req, file, cb) { 
        cb(null, 'public/Imagenes'); 
    },
    filename: function (req, file, cb) { 
        cb(null, Date.now() + path.extname(file.originalname)); 
    }
});
const upload = multer({ storage: storage });

// --- CONEXIÓN A LA BASE DE DATOS ---
const db = mysql.createConnection({
    host: 'localhost',
    user: 'root',      
    password: '12345',      
    database: 'fashion_beauty'
});

db.connect((err) => {
    if (err) return console.error('Error base de datos:', err);
    console.log('✅ Conectado exitosamente a MySQL');

    // 🔥 AUTOCORRECCIÓN DE BASE DE DATOS 🔥
    // Agregamos las columnas necesarias automáticamente por si faltaron crear en Workbench
    const alterQuery = `ALTER TABLE usuarios ADD COLUMN edad INT NULL, ADD COLUMN calle VARCHAR(255) NULL, ADD COLUMN numero VARCHAR(50) NULL, ADD COLUMN delegacion VARCHAR(255) NULL, ADD COLUMN cp VARCHAR(10) NULL, ADD COLUMN correo VARCHAR(255) NULL`;
    db.query(alterQuery, (err) => {
        if (!err) {
            console.log("✅ Columnas para vendedores creadas automáticamente en la BD.");
        }
    });
});


// ==========================================
//          MÓDULO TIENDA (PÚBLICO)
// ==========================================

app.get('/tienda', (req, res) => {
    const qProductos = 'SELECT * FROM inventario WHERE stock > 0 ORDER BY id DESC';
    const qNovedades = `
        SELECT i.*, IFNULL(AVG(r.calificacion), 0) as rating 
        FROM inventario i 
        LEFT JOIN resenas r ON i.id = r.producto_id 
        WHERE i.stock > 0 
        GROUP BY i.id 
        ORDER BY rating DESC, i.id DESC LIMIT 4`;

    db.query(qProductos, (err, productos) => {
        db.query(qNovedades, (err, novedades) => {
            res.render('tienda', { productos, novedades });
        });
    });
});

app.get('/tienda/producto/:id', (req, res) => {
    const prodId = req.params.id;
    const clienteId = req.session.user_id || null;

    db.query('SELECT * FROM inventario WHERE id = ?', [prodId], (err, prodRes) => {
        if (err || !prodRes || prodRes.length === 0) return res.redirect('/tienda');
        const producto = prodRes[0];

        const qResenas = `SELECT r.*, c.nombre_completo, DATE_FORMAT(r.fecha, '%d/%m/%Y') as fecha_f FROM resenas r JOIN clientes c ON r.cliente_id = c.id WHERE r.producto_id = ? ORDER BY r.fecha DESC`;
        
        db.query(qResenas, [prodId], (err, resenas) => {
            const listaResenas = err ? [] : resenas;
            let promedio = 0;
            if (listaResenas.length > 0) {
                const total = listaResenas.reduce((acc, curr) => acc + curr.calificacion, 0);
                promedio = (total / listaResenas.length).toFixed(1);
            }

            if (clienteId && req.session.rol === 'cliente') {
                db.query('SELECT id FROM favoritos WHERE cliente_id = ? AND producto_id = ?', [clienteId, prodId], (errFav, favRes) => {
                    const esFav = (!errFav && favRes && favRes.length > 0);
                    res.render('producto_detalle', { producto, resenas: listaResenas, promedio, esFavorito: esFav });
                });
            } else {
                res.render('producto_detalle', { producto, resenas: listaResenas, promedio, esFavorito: false });
            }
        });
    });
});

app.post('/tienda/favorito', (req, res) => {
    if (!req.session.loggedin || req.session.rol !== 'cliente') return res.redirect('/tienda');
    const { producto_id, accion } = req.body;
    const cliente_id = req.session.user_id;

    if (accion === 'agregar') {
        db.query('INSERT IGNORE INTO favoritos (cliente_id, producto_id) VALUES (?, ?)', [cliente_id, producto_id], () => res.redirect('/tienda/producto/' + producto_id));
    } else {
        db.query('DELETE FROM favoritos WHERE cliente_id = ? AND producto_id = ?', [cliente_id, producto_id], () => res.redirect('/tienda/producto/' + producto_id));
    }
});

app.post('/tienda/resena', (req, res) => {
    if (!req.session.loggedin || req.session.rol !== 'cliente') return res.redirect('/tienda');
    const { producto_id, calificacion, comentario } = req.body;
    
    db.query('INSERT INTO resenas (cliente_id, producto_id, calificacion, comentario) VALUES (?, ?, ?, ?)', 
    [req.session.user_id, producto_id, calificacion, comentario], () => {
        res.redirect('/tienda/producto/' + producto_id);
    });
});

// ==========================================
//        AUTENTICACIÓN DE CLIENTES
// ==========================================

app.post('/tienda/login', (req, res) => {
    const { correo, telefono } = req.body;

    db.query('SELECT * FROM clientes WHERE correo = ? AND (telefono = ? OR password = ?)', [correo, telefono, telefono], (err, results) => {
        if (err) return res.redirect('/tienda?errorLogin=true');

        if (results && results.length > 0) {
            const c = results[0];
            req.session.loggedin = true; 
            req.session.user_id = c.id; 
            req.session.rol = 'cliente'; 
            req.session.nombre = c.nombre_completo; 
            req.session.puntos = c.puntos_acumulados; 
            req.session.save(() => res.redirect('/tienda'));
        } else {
            res.redirect('/tienda?errorLogin=true');
        }
    });
});

app.post('/tienda/registro', (req, res) => {
    const { nombre_completo, telefono, correo } = req.body;
    
    db.query('SELECT id FROM clientes WHERE correo = ? OR telefono = ?', [correo, telefono], (err, results) => {
        if (results && results.length > 0) return res.redirect('/tienda?errorRegistro=true');
        
        db.query('INSERT INTO clientes (nombre_completo, telefono, correo, password) VALUES (?, ?, ?, ?)', 
        [nombre_completo, telefono, correo, telefono], (err) => {
            if (err) return res.redirect('/tienda?errorRegistro=true');

            const mailOptions = {
                from: '"Fashion Beauty ✨" <angel.vazquez.esqueda@gmail.com>',
                to: correo,
                subject: '¡Bienvenida al Club de Recompensas! ✨',
                html: `
                    <div style="max-width: 600px; margin: auto; font-family: sans-serif; color: #333; border: 1px solid #eee; padding: 20px; border-radius: 10px;">
                        <h2 style="color: #d81b60; text-align: center;">¡Hola, ${nombre_completo.split(' ')[0]}! 💖</h2>
                        <p style="font-size: 16px; text-align: center;">Te damos la bienvenida oficial al <b>Club de Recompensas Fashion Beauty</b>.</p>
                        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
                        <p style="font-size: 15px;">Tu registro ha sido un éxito. A partir de hoy, disfrutarás de beneficios exclusivos:</p>
                        <ul style="font-size: 15px; color: #555;">
                            <li style="margin-bottom: 10px;">✨ Acumula <b>1 punto por cada $10 MXN</b> de compra.</li>
                            <li style="margin-bottom: 10px;">💰 Tus puntos valen dinero real (1 punto = $0.50 MXN).</li>
                            <li style="margin-bottom: 10px;">🎁 Acceso anticipado a promociones y novedades.</li>
                        </ul>
                        <div style="background-color: #fdfafb; padding: 15px; border-radius: 10px; margin-top: 25px; text-align: center; border: 1px dashed #f8bbd0;">
                            <p style="margin: 0; font-size: 14px; color: #777;">Para iniciar sesión en tu próxima visita solo necesitas tu número celular:</p>
                            <h3 style="color: #333; letter-spacing: 2px; margin-top: 10px;">${telefono}</h3>
                        </div>
                        <p style="text-align: center; font-size: 12px; color: #aaa; margin-top: 30px;">Gracias por elegir Fashion Beauty. ¡Nos encanta tenerte aquí!</p>
                    </div>`
            };

            transporter.sendMail(mailOptions, (error) => { 
                if (error) console.log("⚠️ Error al enviar correo de bienvenida:", error); 
            });

            res.redirect('/tienda?registroExitoso=true');
        });
    });
});

// ==========================================
//    SISTEMA DE RECUPERACIÓN DE CUENTAS
// ==========================================

app.post('/tienda/recuperar/validar', (req, res) => {
    const { tipo, nombre, dato } = req.body;
    let query = '';
    
    if (tipo === 'correo') {
        query = 'SELECT id FROM clientes WHERE nombre_completo = ? AND telefono = ?';
    } else {
        query = 'SELECT id FROM clientes WHERE nombre_completo = ? AND correo = ?';
    }

    db.query(query, [nombre, dato], (err, results) => {
        if (err || results.length === 0) return res.json({ success: false });
        res.json({ success: true, cliente_id: results[0].id });
    });
});

app.post('/tienda/recuperar/actualizar-correo', (req, res) => {
    const { cliente_id, nuevo_correo } = req.body;
    
    db.query('SELECT nombre_completo FROM clientes WHERE id = ?', [cliente_id], (err, results) => {
        if(err || results.length === 0) return res.redirect('/tienda');
        const nombreCliente = results[0].nombre_completo.split(' ')[0];

        db.query('UPDATE clientes SET correo = ? WHERE id = ?', [nuevo_correo, cliente_id], (err2) => {
            if(err2) return res.redirect('/tienda');

            const mailOptions = {
                from: '"Fashion Beauty ✨" <angel.vazquez.esqueda@gmail.com>',
                to: nuevo_correo,
                subject: 'Actualización de Correo Exitosa ✨',
                html: `
                    <div style="max-width: 600px; margin: auto; font-family: sans-serif; color: #333; border: 1px solid #eee; padding: 20px; border-radius: 10px;">
                        <h2 style="color: #d81b60; text-align: center;">¡Hola, ${nombreCliente}! 💖</h2>
                        <p style="text-align: center; font-size: 16px;">Hemos actualizado tu correo electrónico en nuestro Club de Recompensas.</p>
                        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
                        <p style="text-align: center;">Este será el nuevo correo donde recibirás tus tickets de compra y alertas de seguridad. Tu número de teléfono sigue siendo tu llave de acceso para iniciar sesión.</p>
                    </div>`
            };
            transporter.sendMail(mailOptions, () => {});
            
            req.session.destroy(() => {
                res.redirect('/tienda?updateExitoso=true');
            });
        });
    });
});

app.post('/tienda/recuperar/actualizar-tel', (req, res) => {
    const { cliente_id, nuevo_telefono } = req.body;

    db.query('SELECT nombre_completo, correo FROM clientes WHERE id = ?', [cliente_id], (err, results) => {
        if(err || results.length === 0) return res.redirect('/tienda');
        const correo_actual = results[0].correo;
        const nombreCliente = results[0].nombre_completo.split(' ')[0];

        db.query('UPDATE clientes SET telefono = ?, password = ? WHERE id = ?', [nuevo_telefono, nuevo_telefono, cliente_id], (err2) => {
            if(err2) return res.redirect('/tienda');

            const mailOptions = {
                from: '"Fashion Beauty ✨" <angel.vazquez.esqueda@gmail.com>',
                to: correo_actual,
                subject: 'Actualización de Teléfono de Acceso 📱',
                html: `
                    <div style="max-width: 600px; margin: auto; font-family: sans-serif; color: #333; border: 1px solid #eee; padding: 20px; border-radius: 10px;">
                        <h2 style="color: #d81b60; text-align: center;">¡Hola, ${nombreCliente}! 💖</h2>
                        <p style="text-align: center; font-size: 16px;">Hemos actualizado con éxito tu teléfono de acceso en Fashion Beauty.</p>
                        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
                        <div style="background-color: #fdfafb; padding: 15px; border-radius: 10px; margin-top: 20px; text-align: center; border: 1px dashed #f8bbd0;">
                            <p style="margin: 0; font-size: 14px; color: #777;">Tu nuevo número para iniciar sesión es:</p>
                            <h3 style="color: #333; letter-spacing: 2px; margin-top: 10px;">${nuevo_telefono}</h3>
                        </div>
                    </div>`
            };
            transporter.sendMail(mailOptions, () => {});
            
            req.session.destroy(() => {
                res.redirect('/tienda?updateExitoso=true');
            });
        });
    });
});

app.get('/tienda/mis-pedidos', (req, res) => {
    if (!req.session.loggedin || req.session.rol !== 'cliente') return res.redirect('/tienda');
    
    const cliente_id = req.session.user_id;
    // Excluimos cancelados y devoluciones para que solo vean activos aquí
    const query = `
        SELECT v.id as venta_id, v.total, v.metodo_pago, DATE_FORMAT(v.fecha, '%d/%m/%Y %H:%i') as fecha_f,
               i.nombre as producto, i.foto, dv.cantidad, dv.precio_unitario
        FROM ventas v
        JOIN detalle_ventas dv ON v.id = dv.venta_id
        JOIN inventario i ON dv.producto_id = i.id
        WHERE v.cliente_id = ? AND v.estado = 'activo'
        ORDER BY v.fecha DESC
    `;
    
    db.query(query, [cliente_id], (err, results) => {
        if (err) return res.send("Error al cargar pedidos");
        
        const pedidos = {};
        results.forEach(row => {
            if (!pedidos[row.venta_id]) pedidos[row.venta_id] = { id: row.venta_id, total: row.total, fecha: row.fecha_f, metodo: row.metodo_pago, items: [] };
            pedidos[row.venta_id].items.push(row);
        });
        
        res.render('mis_pedidos', { pedidos: Object.values(pedidos) });
    });
});

// ==========================================
//    MÓDULO DE DEVOLUCIONES (NUEVO)
// ==========================================

// 1. Mostrar pantalla de devoluciones (solo pedidos activos elegibles)
app.get('/tienda/devoluciones', (req, res) => {
    if (!req.session.loggedin || req.session.rol !== 'cliente') return res.redirect('/tienda');
    
    const cliente_id = req.session.user_id;
    const query = `
        SELECT v.id as venta_id, v.total, v.metodo_pago, DATE_FORMAT(v.fecha, '%d/%m/%Y %H:%i') as fecha_f,
               i.nombre as producto, i.foto, dv.cantidad, dv.precio_unitario
        FROM ventas v
        JOIN detalle_ventas dv ON v.id = dv.venta_id
        JOIN inventario i ON dv.producto_id = i.id
        WHERE v.cliente_id = ? AND v.estado = 'activo'
        ORDER BY v.fecha DESC
    `;
    
    db.query(query, [cliente_id], (err, results) => {
        if (err) return res.send("Error al cargar pedidos");
        const pedidos = {};
        results.forEach(row => {
            if (!pedidos[row.venta_id]) pedidos[row.venta_id] = { id: row.venta_id, total: row.total, fecha: row.fecha_f, metodo: row.metodo_pago, items: [] };
            pedidos[row.venta_id].items.push(row);
        });
        res.render('devoluciones', { pedidos: Object.values(pedidos) });
    });
});

// 2. Procesar Devolución y cambiar estado
app.post('/tienda/devoluciones/procesar', (req, res) => {
    if (!req.session.loggedin || req.session.rol !== 'cliente') return res.json({ success: false });

    const { venta_id, motivo, paqueteria } = req.body;
    const cliente_id = req.session.user_id;

    db.query('SELECT total, puntos_usados FROM ventas WHERE id = ? AND cliente_id = ? AND estado = "activo"', [venta_id, cliente_id], (errVenta, rows) => {
        if (errVenta || !rows || rows.length === 0) return res.json({ success: false, message: 'Pedido no elegible para devolución.' });

        const totalVenta = rows[0].total;
        const puntosUsados = rows[0].puntos_usados || 0; 
        const puntosARestar = (puntosUsados > 0) ? 0 : Math.floor(totalVenta / 10); 
        const motivoCompleto = `Devolución: ${motivo} (${paqueteria})`;

        // Lo marcamos como "devuelto"
        db.query('UPDATE ventas SET estado = ?, motivo_cancelacion = ? WHERE id = ? AND cliente_id = ?', 
        ['devuelto', motivoCompleto, venta_id, cliente_id], (err, result) => {
            if (err || result.affectedRows === 0) return res.json({ success: false });

            // Reembolso matemático justo
            db.query('UPDATE clientes SET puntos_acumulados = GREATEST(0, puntos_acumulados - ? + ?) WHERE id = ?', 
            [puntosARestar, puntosUsados, cliente_id], (errPuntos) => {
                
                if (!errPuntos && typeof req.session.puntos !== 'undefined') {
                    req.session.puntos = Math.max(0, req.session.puntos - puntosARestar + puntosUsados);
                }

                // Regresamos stock
                db.query('SELECT producto_id, cantidad FROM detalle_ventas WHERE venta_id = ?', [venta_id], (errItems, items) => {
                    if (!errItems && items && items.length > 0) {
                        let totalItems = items.length;
                        items.forEach(item => {
                            db.query('UPDATE inventario SET stock = stock + ? WHERE id = ?', [item.cantidad, item.producto_id], () => {
                                totalItems--;
                                if (totalItems === 0) {
                                    req.session.save(() => res.json({ success: true, guia_url: `/tienda/devoluciones/guia/${venta_id}/${encodeURIComponent(paqueteria)}` }));
                                }
                            });
                        });
                    } else {
                        req.session.save(() => res.json({ success: true, guia_url: `/tienda/devoluciones/guia/${venta_id}/${encodeURIComponent(paqueteria)}` }));
                    }
                });
            });
        });
    });
});

// 3. Generar PDF de la Guía de Devolución
app.get('/tienda/devoluciones/guia/:id/:paqueteria', (req, res) => {
    if (!req.session.loggedin || req.session.rol !== 'cliente') return res.redirect('/login');
    
    const ventaId = req.params.id;
    const paqueteria = decodeURIComponent(req.params.paqueteria);
    // Generar número de guía aleatorio estilo real
    const prefijo = paqueteria.substring(0, 2).toUpperCase();
    const numGuia = `${prefijo}${Math.floor(1000000000 + Math.random() * 9000000000)}MX`;

    const doc = new PDFDocument({ margin: 50, size: 'A4' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename=Etiqueta_Devolucion_${ventaId}.pdf`);
    doc.pipe(res);

    // Diseño del PDF
    doc.fontSize(22).text('ETIQUETA DE DEVOLUCIÓN', { align: 'center' }).moveDown();
    
    doc.rect(50, doc.y, 495, 120).stroke(); // Caja
    doc.moveDown(1);
    doc.fontSize(14).text(` Paquetería: ${paqueteria}`, { indent: 20 });
    doc.text(` Pedido Asociado: #${ventaId}`, { indent: 20 });
    doc.text(` Fecha de Generación: ${new Date().toLocaleDateString()}`, { indent: 20 }).moveDown();

    doc.fontSize(16).text('INSTRUCCIONES DE ENVÍO:', { underline: true }).moveDown(0.5);
    doc.fontSize(12).text('1. Imprime esta etiqueta de forma legible.');
    doc.text('2. Empaqueta los artículos de forma segura en su bolsa original.');
    doc.text('3. Pega la etiqueta en el exterior del paquete con cinta transparente.');
    doc.text(`4. Entrega el paquete en cualquier sucursal autorizada de ${paqueteria}.`).moveDown(3);

    // Simulación de Código de Barras y Número de guía
    doc.fontSize(40).text(`|||||| |||||||| |||||||| ||||||`, { align: 'center' });
    doc.fontSize(14).text(`Guía de Rastreo: ${numGuia}`, { align: 'center' }).moveDown();
    
    doc.fontSize(10).fillColor('gray').text('Fashion Beauty - Devoluciones Autorizadas', { align: 'center' });

    doc.end();
});


app.post('/tienda/mis-pedidos/cancelar', (req, res) => {
    if (!req.session.loggedin || req.session.rol !== 'cliente') return res.json({ success: false });

    const { venta_id, motivo } = req.body;
    const cliente_id = req.session.user_id;

    db.query('SELECT total, puntos_usados FROM ventas WHERE id = ? AND cliente_id = ? AND estado != "cancelado"', [venta_id, cliente_id], (errVenta, rows) => {
        if (errVenta || !rows || rows.length === 0) {
            return res.json({ success: false, message: 'Pedido no encontrado o ya cancelado previamente.' });
        }

        const totalVenta = rows[0].total;
        const puntosUsados = rows[0].puntos_usados || 0; 
        
        const puntosARestar = (puntosUsados > 0) ? 0 : Math.floor(totalVenta / 10); 

        db.query('UPDATE ventas SET estado = ?, motivo_cancelacion = ? WHERE id = ? AND cliente_id = ?', 
        ['cancelado', motivo, venta_id, cliente_id], (err, result) => {
            if (err || result.affectedRows === 0) return res.json({ success: false });

            db.query('UPDATE clientes SET puntos_acumulados = GREATEST(0, puntos_acumulados - ? + ?) WHERE id = ?', 
            [puntosARestar, puntosUsados, cliente_id], (errPuntos) => {
                
                if (!errPuntos && typeof req.session.puntos !== 'undefined') {
                    req.session.puntos = Math.max(0, req.session.puntos - puntosARestar + puntosUsados);
                }

                db.query('SELECT producto_id, cantidad FROM detalle_ventas WHERE venta_id = ?', [venta_id], (errItems, items) => {
                    if (!errItems && items && items.length > 0) {
                        let totalItems = items.length;
                        items.forEach(item => {
                            db.query('UPDATE inventario SET stock = stock + ? WHERE id = ?', [item.cantidad, item.producto_id], () => {
                                totalItems--;
                                if (totalItems === 0) {
                                    req.session.save(() => res.json({ success: true }));
                                }
                            });
                        });
                    } else {
                        req.session.save(() => res.json({ success: true }));
                    }
                });
            });
        });
    });
});

// ==========================================
//          SISTEMA DE EMPLEADOS
// ==========================================

app.get('/login', (req, res) => {
    if(req.session.loggedin) {
        res.redirect('/');
    } else {
        res.render('login', { estilo_extra: 'login.css', error: false });
    }
});

app.post('/login', (req, res) => {
    const { username, password } = req.body;
    db.query('SELECT * FROM usuarios WHERE username = ? AND password = ?', [username, password], (err, results) => {
        if (results && results.length > 0) {
            const u = results[0];
            req.session.loggedin = true; 
            req.session.user_id = u.id; 
            req.session.rol = u.rol; 
            req.session.nombre = u.nombre;
            
            // 🔥 REDIRECCIÓN INTELIGENTE SEGÚN EL ROL 🔥
            if (u.rol === 'admin') {
                res.redirect('/admin/dashboard'); // Los jefes van aquí
            } else {
                res.redirect('/vendedor/dashboard'); // Los empleados van aquí
            }
            
        } else {
            res.render('login', { estilo_extra: 'login.css', error: true });
        }
    });
});

app.get('/logout', (req, res) => {
    req.session.destroy(() => {
        res.redirect('/tienda');
    });
});
// 🔥 NUEVO APARTADO: VISUALIZACIÓN DE EMPLEADOS 🔥
app.get('/empleados', (req, res) => { 
    if (!req.session.loggedin || req.session.rol !== 'admin') return res.redirect('/login'); 
    
    db.query("SELECT id, username, nombre, edad, calle, numero, delegacion, cp, correo FROM usuarios WHERE rol = 'vendedor' ORDER BY id DESC", (err, r) => {
        res.render('empleados', { empleados: r || [] });
    }); 
});

// --- ACTUALIZAR DATOS DE EMPLEADOS ---
app.post('/empleados/editar/:id', (req, res) => {
    if (!req.session.loggedin || req.session.rol !== 'admin') {
        return res.redirect('/login');
    }

    const idEmpleado = req.params.id;
    const { edad, correo, calle, numero, delegacion, cp } = req.body;

    const query = `
        UPDATE usuarios 
        SET edad = ?, correo = ?, calle = ?, numero = ?, delegacion = ?, cp = ? 
        WHERE id = ? AND rol = 'vendedor'
    `;

    db.query(query, [edad, correo, calle, numero, delegacion, cp, idEmpleado], (err) => {
        if (err) {
            console.error("❌ Error al actualizar empleado:", err.message);
        }
        // Recargamos la misma página para ver los cambios instantáneamente
        res.redirect('/empleados');
    });
});

// --- ASCENDER A ADMINISTRADOR ---
app.post('/empleados/ascender/:id', (req, res) => {
    if (!req.session.loggedin || req.session.rol !== 'admin') return res.redirect('/login');

    const idEmpleado = req.params.id;
    const adminPassword = req.body.admin_password; // La contraseña que escribes en el modal
    const idAdminActual = req.session.user_id;

    // 1. Verificamos que TU contraseña actual coincida con la base de datos
    db.query('SELECT * FROM usuarios WHERE id = ? AND password = ?', [idAdminActual, adminPassword], (err, results) => {
        if (err || results.length === 0) {
            // Contraseña incorrecta, rechazamos la acción
            return res.redirect('/empleados?errorAdmin=true');
        }

        // 2. Si es correcta, le damos el poder de admin al empleado
        db.query('UPDATE usuarios SET rol = "admin" WHERE id = ?', [idEmpleado], (err2) => {
            if (err2) console.error(err2);
            res.redirect('/empleados?exitoAscenso=true');
        });
    });
});

// --- ELIMINAR EMPLEADO ---
app.post('/empleados/eliminar/:id', (req, res) => {
    if (!req.session.loggedin || req.session.rol !== 'admin') return res.redirect('/login');
    
    const idEmpleado = req.params.id;
    // Eliminamos permanentemente al empleado
    db.query('DELETE FROM usuarios WHERE id = ?', [idEmpleado], (err) => {
        if (err) console.error(err);
        res.redirect('/empleados?exitoEliminar=true');
    });
});

// --- REGISTRO DE NUEVOS VENDEDORES (SOLO ADMIN) ---
app.post('/admin/registrar-vendedor', (req, res) => {
    if (!req.session.loggedin || req.session.rol !== 'admin') {
        return res.status(403).send("No tienes permiso para hacer esto.");
    }

    const { nombre, edad, calle, numero, delegacion, cp, correo } = req.body;
    
    // 1. LÓGICA DEL USUARIO: Tomamos el primer nombre, quitamos acentos, lo hacemos minúscula y agregamos _emp
    const primerNombre = nombre.trim().split(' ')[0].toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const username = `${primerNombre}_emp`;

    // 2. LÓGICA DE CONTRASEÑA: Genera un número aleatorio de 8 dígitos (ej. 48291047)
    const password = Math.floor(10000000 + Math.random() * 90000000).toString();
    const rol = 'vendedor';

    // 3. GUARDAMOS EN BASE DE DATOS
    const query = `
        INSERT INTO usuarios (username, password, rol, nombre, edad, calle, numero, delegacion, cp, correo) 
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    db.query(query, [username, password, rol, nombre, edad, calle, numero, delegacion, cp, correo], (err, result) => {
        if (err) {
            // 🔥 AQUÍ SE IMPRIME EL ERROR EXACTO EN TU TERMINAL PARA VER QUÉ FALLA 🔥
            console.error("❌ ERROR AL REGISTRAR EN LA BASE DE DATOS:", err.message);
            return res.redirect('/admin/dashboard?errorRegistroVendedor=true');
        }

        // 4. ENVIAMOS EL CORREO AL NUEVO EMPLEADO
        const mailOptions = {
            from: '"Fashion Beauty - Admin" <angel.vazquez.esqueda@gmail.com>',
            to: correo,
            subject: '¡Bienvenido al equipo Fashion Beauty! 🛍️',
            html: `
                <div style="max-width: 600px; margin: auto; font-family: sans-serif; color: #333; border: 1px solid #eee; padding: 20px; border-radius: 10px;">
                    <h2 style="color: #d81b60; text-align: center;">¡Felicidades, ${nombre.split(' ')[0]}! 🎉</h2>
                    <p style="font-size: 16px; text-align: center;">Te damos la bienvenida oficial como parte del equipo de <b>Fashion Beauty</b>.</p>
                    <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
                    <p style="font-size: 15px;">Tu perfil ha sido creado exitosamente por el administrador. Aquí tienes tus credenciales de acceso para entrar al sistema de ventas:</p>
                    
                    <div style="background-color: #f8f9fa; padding: 20px; border-radius: 10px; margin-top: 20px; border: 1px solid #ddd; text-align: center;">
                        <p style="margin: 5px 0; font-size: 16px;"><b>👤 Usuario:</b> <span style="color: #d81b60; font-size: 22px; font-weight: bold; letter-spacing: 1px; display: block; margin-top: 5px;">${username}</span></p>
                        <br>
                        <p style="margin: 5px 0; font-size: 16px;"><b>🔑 Contraseña:</b> <span style="color: #d81b60; font-size: 22px; font-weight: bold; letter-spacing: 3px; display: block; margin-top: 5px;">${password}</span></p>
                    </div>
                    
                    <p style="text-align: center; font-size: 14px; color: #777; margin-top: 25px;"><i>Recomendación: Guarda estos datos en un lugar seguro.</i></p>
                    <p style="text-align: center; font-size: 14px; color: #333; font-weight: bold;">¡Mucho éxito en tus ventas!</p>
                </div>`
        };

        transporter.sendMail(mailOptions, (error) => { 
            if (error) console.log("⚠️ Error al enviar correo de empleado:", error); 
        });

        res.redirect('/admin/dashboard?registroVendedorExitoso=true');
    });
});

app.get('/admin/dashboard', (req, res) => {
    if (req.session.loggedin && req.session.rol === 'admin') {
        const qVentasHoy = "SELECT SUM(total) as total FROM ventas WHERE DATE(fecha) = CURDATE()";
        const qTotalStock = "SELECT SUM(stock) as total FROM inventario";
        const qAlertas = "SELECT nombre, talla, stock FROM inventario WHERE stock < 5 LIMIT 3";
       const qUltimasVentas = `SELECT v.id, v.total, v.estado, DATE_FORMAT(v.fecha, '%h:%i %p') as hora, c.nombre_completo as cliente  FROM ventas v LEFT JOIN clientes c ON v.cliente_id = c.id ORDER BY v.fecha DESC LIMIT 5`;

        db.query(qVentasHoy, (err, rVentas) => {
            db.query(qTotalStock, (err, rStock) => {
                db.query(qAlertas, (err, rAlertas) => {
                    db.query(qUltimasVentas, (err, rTransacciones) => {
                        const ventasHoy = (rVentas && rVentas[0].total) ? rVentas[0].total : 0;
                        res.render('dashboard_admin', { 
                            ventasHoy, 
                            totalProductos: rStock[0].total || 0, 
                            alertas: rAlertas || [], 
                            transacciones: rTransacciones || [], 
                            ganancia: (ventasHoy * 0.3).toFixed(2) 
                        });
                    });
                });
            });
        });
    } else {
        res.redirect('/login');
    }
});

app.get('/vendedor/dashboard', (req, res) => {
    if (req.session.loggedin && req.session.rol !== 'admin') { 
        const vendedor_id = req.session.user_id;
        const qMisVentas = "SELECT SUM(total) as total FROM ventas WHERE vendedor_id = ? AND DATE(fecha) = CURDATE()";
        const qAlertas = "SELECT nombre, talla, stock FROM inventario WHERE stock < 5 LIMIT 3";
        const qMisUltimasVentas = `SELECT v.id, v.total, DATE_FORMAT(v.fecha, '%h:%i %p') as hora, c.nombre_completo as cliente FROM ventas v LEFT JOIN clientes c ON v.cliente_id = c.id WHERE v.vendedor_id = ? ORDER BY v.fecha DESC LIMIT 5`;

        db.query(qMisVentas, [vendedor_id], (err, rVentas) => {
            db.query(qAlertas, (err, rAlertas) => {
                db.query(qMisUltimasVentas, [vendedor_id], (err, rTransacciones) => {
                    res.render('dashboard_vendedor', { 
                        misVentasHoy: (rVentas && rVentas[0].total) ? rVentas[0].total : 0, 
                        alertas: rAlertas || [], 
                        transacciones: rTransacciones || [] 
                    });
                });
            });
        });
    } else {
        res.redirect('/login');
    }
});

// ==========================================
//        CHECKOUT WEB SINCRONIZADO
// ==========================================

app.get('/tienda/checkout', (req, res) => {
    res.render('checkout', { 
        cliente_id: req.session.rol === 'cliente' ? req.session.user_id : null, 
        nombre_cliente: req.session.rol === 'cliente' ? req.session.nombre : '' 
    });
});

app.post('/tienda/checkout/procesar', (req, res) => {
    const { cliente_id, total, items, metodo_pago, correo, direccion, usar_puntos } = req.body;
    const parsedClienteId = (cliente_id && cliente_id !== 'null' && cliente_id !== '') ? parseInt(cliente_id) : null;

    let subtotalReal = items.reduce((acc, item) => acc + (item.precio * item.cantidad), 0);
    
    let totalPagar = subtotalReal;
    let puntosARestar = 0;
    let puntosAGanar = 0;
    let textoDescuentoCorreo = '';

    const registrarVentaEnDB = () => {
        db.query('INSERT INTO ventas (total, vendedor_id, cliente_id, metodo_pago, estado, puntos_usados) VALUES (?, NULL, ?, ?, "activo", ?)', 
        [totalPagar, parsedClienteId, metodo_pago, puntosARestar], (err, result) => {
            if (err) return res.status(500).json({ success: false });
            
            const venta_id = result.insertId;
            
            items.forEach(item => {
                const idProducto = item.id_real ? item.id_real : item.id;
                db.query('INSERT INTO detalle_ventas (venta_id, producto_id, cantidad, precio_unitario) VALUES (?, ?, ?, ?)', 
                [venta_id, idProducto, item.cantidad, item.precio]);
                
                db.query('UPDATE inventario SET stock = stock - ? WHERE id = ?', 
                [item.cantidad, idProducto]);
            });

            if (correo) {
                let listaProductosHTML = '';
                items.forEach(it => {
                    listaProductosHTML += `
                        <tr>
                            <td style="padding: 10px; border-bottom: 1px solid #eee;">${it.nombre}</td>
                            <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: center;">${it.cantidad}</td>
                            <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right;">$${it.precio * it.cantidad}</td>
                        </tr>`;
                });

                let bloqueEspecialPago = '';
                if (metodo_pago === 'efectivo') {
                    const ref = "750" + Math.floor(100000000 + Math.random() * 900000000);
                    bloqueEspecialPago = `
                        <div style="background-color: #fff3cd; padding: 20px; text-align: center; border: 1px solid #ffeeba; border-radius: 10px;">
                            <h4 style="margin: 0; color: #856404;">PAGO EN OXXO 🏪</h4>
                            <p style="margin: 10px 0;">Dicta esta referencia en caja:</p>
                            <b style="font-size: 24px; letter-spacing: 3px; display: block; background: white; padding: 10px; border-radius: 5px;">${ref}</b>
                            <small style="color: #856404;">Monto a pagar: $${totalPagar}</small>
                        </div>`;
                } else if (metodo_pago === 'transferencia') {
                    bloqueEspecialPago = `
                        <div style="background-color: #e2e3e5; padding: 20px; border: 1px solid #d6d8db; border-radius: 10px;">
                            <h4 style="margin: 0; color: #383d41;">TRANSFERENCIA SPEI 🏦</h4>
                            <p style="margin: 5px 0;"><b>Banco:</b> STP (Fashion Beauty)</p>
                            <p style="margin: 5px 0;"><b>CLABE:</b> 6461 8012 3456 7890 12</p>
                            <p style="margin: 5px 0;"><b>Concepto:</b> Pedido #${venta_id}</p>
                        </div>`;
                } else {
                    bloqueEspecialPago = `
                        <div style="background-color: #d4edda; padding: 20px; text-align: center; color: #155724; border: 1px solid #c3e6cb; border-radius: 10px;">
                            <h4 style="margin: 0;">PAGO APROBADO 💳</h4>
                            <p>Tu pago con tarjeta se procesó correctamente.</p>
                        </div>`;
                }

                const mailOptions = {
                    from: '"Fashion Beauty ✨" <angel.vazquez.esqueda@gmail.com>',
                    to: correo,
                    subject: `Ticket de Compra #${venta_id} - Fashion Beauty`,
                    html: `
                        <div style="max-width: 600px; margin: auto; font-family: sans-serif; color: #333; border: 1px solid #eee; padding: 20px; border-radius: 10px;">
                            <h2 style="color: #d81b60; text-align: center;">¡Gracias por tu compra! ✨</h2>
                            <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
                                <thead><tr style="background-color: #f8f9fa;"><th>Producto</th><th>Cant.</th><th style="text-align:right;">Subtotal</th></tr></thead>
                                <tbody>${listaProductosHTML}</tbody>
                            </table>
                            ${textoDescuentoCorreo}
                            <div style="text-align: right; margin-bottom: 30px;">
                                <h3 style="margin: 0;">Total neto pagado: <span style="color: #d81b60;">$${totalPagar}</span></h3>
                            </div>
                            ${bloqueEspecialPago}
                            <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
                            <p style="text-align: center; font-size: 12px; color: #777;">Dirección de envío: ${direccion}</p>
                        </div>`
                };

                transporter.sendMail(mailOptions, (error) => { if (error) console.log(error); });
            }
            
            // 🛑 LA CLAVE AQUÍ: Primero actualizamos la BD y solo cuando termine respondemos y guardamos la sesión
            if (parsedClienteId) {
                db.query('UPDATE clientes SET puntos_acumulados = puntos_acumulados - ? + ? WHERE id = ?', 
                [puntosARestar, puntosAGanar, parsedClienteId], () => {
                    if (req.session.user_id === parsedClienteId) {
                        req.session.puntos = Math.max(0, (req.session.puntos || 0) - puntosARestar + puntosAGanar);
                        req.session.save(() => {
                            res.json({ success: true, venta_id: venta_id, total_pagar: totalPagar });
                        });
                    } else {
                        res.json({ success: true, venta_id: venta_id, total_pagar: totalPagar });
                    }
                });
            } else {
                res.json({ success: true, venta_id: venta_id, total_pagar: totalPagar });
            }
        });
    };

    if (parsedClienteId) {
        db.query('SELECT puntos_acumulados FROM clientes WHERE id = ?', [parsedClienteId], (err, rows) => {
            let puntosActuales = (rows && rows.length > 0) ? rows[0].puntos_acumulados : 0;
            
            if (usar_puntos && puntosActuales > 0) {
                let descuentoMaximo = puntosActuales * 0.5;
                if (descuentoMaximo > subtotalReal) {
                    puntosARestar = Math.ceil(subtotalReal / 0.5);
                    totalPagar = 0;
                    textoDescuentoCorreo = `<div style="text-align: right; color: #28a745; font-weight: bold; margin-bottom: 10px;">Descuento por puntos: -$${subtotalReal.toFixed(2)}</div>`;
                } else {
                    puntosARestar = puntosActuales;
                    totalPagar = subtotalReal - descuentoMaximo;
                    textoDescuentoCorreo = `<div style="text-align: right; color: #28a745; font-weight: bold; margin-bottom: 10px;">Descuento por puntos: -$${descuentoMaximo.toFixed(2)}</div>`;
                }
                puntosAGanar = 0; 
            } else {
                puntosAGanar = Math.floor(totalPagar / 10);
            }
            registrarVentaEnDB();
        });
    } else {
        registrarVentaEnDB();
    }
});


// ==========================================
//    MÓDULOS DE INVENTARIO Y POS (EMPLEADOS)
// ==========================================

app.get('/inventario', (req, res) => {
    if (!req.session.loggedin) return res.redirect('/login');
    
    db.query('SELECT * FROM inventario ORDER BY id DESC', (err, results) => {
        res.render('inventario', { productos: results || [] });
    });
});

app.get('/inventario/nuevo', (req, res) => {
    if (req.session.loggedin) {
        res.render('nuevo_producto');
    } else {
        res.redirect('/login');
    }
});

app.post('/inventario/nuevo', upload.single('foto'), (req, res) => {
    const { codigo_padre, sku, nombre, descripcion_corta, talla, color, precio_compra, precio_venta, stock, categoria, tags } = req.body;
    const rutaFoto = req.file ? '/Imagenes/' + req.file.filename : '/Imagenes/sin-foto.png';
    
    db.query(`INSERT INTO inventario (codigo_padre, sku, nombre, descripcion_corta, talla, color, precio_compra, precio_venta, stock, categoria, tags, foto) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, 
    [codigo_padre, sku, nombre, descripcion_corta, talla, color, precio_compra, precio_venta, stock, categoria, tags, rutaFoto], () => {
        res.redirect('/inventario');
    });
});

app.post('/inventario/eliminar/:id', (req, res) => { 
    db.query('DELETE FROM inventario WHERE id = ?', [req.params.id], () => {
        res.redirect('/inventario');
    }); 
});

app.post('/inventario/editar/:id', upload.single('foto_nueva'), (req, res) => {
    const { nombre, descripcion_corta, categoria, talla, color, precio_compra, precio_venta, stock, tags, foto_actual } = req.body;
    const rutaFoto = req.file ? '/Imagenes/' + req.file.filename : foto_actual;
    
    db.query(`UPDATE inventario SET nombre=?, descripcion_corta=?, categoria=?, talla=?, color=?, precio_compra=?, precio_venta=?, stock=?, tags=?, foto=? WHERE id=?`, 
    [nombre, descripcion_corta, categoria, talla, color, precio_compra, precio_venta, stock, tags, rutaFoto, req.params.id], () => {
        res.redirect('/inventario');
    });
});

app.get('/clientes', (req, res) => { 
    if (!req.session.loggedin) return res.redirect('/login'); 
    
    db.query("SELECT id, nombre_completo, telefono, correo, puntos_acumulados, DATE_FORMAT(fecha_registro, '%d/%m/%Y') as fecha_corta FROM clientes ORDER BY id DESC", (err, r) => {
        res.render('clientes', { clientes: r || [] });
    }); 
});

app.post('/clientes/nuevo', (req, res) => { 
    db.query('INSERT INTO clientes (nombre_completo, telefono, correo, password) VALUES (?, ?, ?, ?)', 
    [req.body.nombre_completo, req.body.telefono, req.body.correo, req.body.telefono], () => {
        res.redirect('/clientes');
    }); 
});

app.get('/ventas', (req, res) => { 
    if (!req.session.loggedin) return res.redirect('/login'); 
    
    db.query('SELECT * FROM inventario WHERE stock > 0', (err, p) => {
        db.query('SELECT id, nombre_completo, telefono FROM clientes', (err, c) => {
            res.render('ventas', { productos: p || [], clientes: c || [] });
        });
    }); 
});

app.post('/ventas/finalizar', (req, res) => {
    const { cliente_id, total, items } = req.body;
    
    db.query('INSERT INTO ventas (total, vendedor_id, cliente_id) VALUES (?, ?, ?)', 
    [total, req.session.user_id, cliente_id], (err, result) => {
        const ventaId = result.insertId;
        
        items.forEach(item => { 
            const idProducto = item.id_real ? item.id_real : item.id;
            db.query('INSERT INTO detalle_ventas (venta_id, producto_id, cantidad, precio_unitario) VALUES (?, ?, ?, ?)', 
            [ventaId, idProducto, item.cantidad, item.precio]); 
            
            db.query('UPDATE inventario SET stock = stock - ? WHERE id = ?', 
            [item.cantidad, idProducto]); 
        });
        
        if (cliente_id) {
            db.query('UPDATE clientes SET puntos_acumulados = puntos_acumulados + ? WHERE id = ?', 
            [Math.floor(total / 10), cliente_id]);
        }
        
        res.json({ success: true, venta_id: ventaId });
    });
});

app.get('/ventas/ticket/:id', (req, res) => {
    if (!req.session.loggedin) return res.redirect('/login');
    
    const ventaId = req.params.id;

    const queryVenta = `
        SELECT v.*, c.nombre_completo as cliente, u.nombre as vendedor 
        FROM ventas v 
        LEFT JOIN clientes c ON v.cliente_id = c.id 
        LEFT JOIN usuarios u ON v.vendedor_id = u.id 
        WHERE v.id = ?`;
        
    db.query(queryVenta, [ventaId], (err, resultVenta) => {
        if (err || resultVenta.length === 0) return res.status(404).send('Venta no encontrada');
        const venta = resultVenta[0];
        
        db.query('SELECT dv.*, i.nombre FROM detalle_ventas dv JOIN inventario i ON dv.producto_id = i.id WHERE dv.venta_id = ?', [ventaId], (err, items) => {
            
            const doc = new PDFDocument({ margin: 30, size: [250, 600] });
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', `inline; filename=ticket_${ventaId}.pdf`);
            doc.pipe(res);

            doc.fontSize(16).text('FASHION BEAUTY', { align: 'center' });
            doc.fontSize(10).text('Ticket de Venta Físico', { align: 'center' });
            doc.text(`Folio: #${venta.id}`, { align: 'center' });
            doc.text(`Fecha: ${new Date(venta.fecha).toLocaleString()}`, { align: 'center' });
            doc.text('----------------------------------', { align: 'center' });
            
            if (venta.cliente) doc.text(`Cliente Socio: ${venta.cliente}`);
            if (venta.vendedor) doc.text(`Le atendió: ${venta.vendedor}`);
            
            doc.text('----------------------------------', { align: 'center' });
            
            items.forEach(item => {
                doc.text(`${item.cantidad}x ${item.nombre}`);
                doc.text(`$${item.precio_unitario} c/u  ->  $${item.cantidad * item.precio_unitario}`, { align: 'right' });
            });
            
            doc.text('----------------------------------', { align: 'center' });
            doc.fontSize(14).text(`TOTAL: $${venta.total}`, { align: 'right' });
            doc.text('----------------------------------', { align: 'center' });
            doc.fontSize(10).text('¡Gracias por tu preferencia!', { align: 'center' });
            
            doc.end();
        });
    });
});

app.get('/historial', (req, res) => { 
    if (!req.session.loggedin) return res.redirect('/login'); 
    
    // Agregamos v.estado en el SELECT
    const q = `SELECT v.id, v.total, v.estado, DATE_FORMAT(v.fecha, '%d/%m/%Y %H:%i') as fecha_formateada, 
               c.nombre_completo as cliente, u.nombre as vendedor 
               FROM ventas v 
               LEFT JOIN clientes c ON v.cliente_id = c.id 
               LEFT JOIN usuarios u ON v.vendedor_id = u.id 
               ORDER BY v.fecha DESC`;

    db.query(q, (err, r) => {
        res.render('historial', { ventas: r || [] });
    }); 
});
app.post('/historial/eliminar/:id', (req, res) => { 
    db.query('DELETE FROM ventas WHERE id = ?', [req.params.id], () => {
        res.redirect('/historial');
    }); 
});

// ==========================================
//          FINANZAS Y ESTADÍSTICAS
// ==========================================

app.get('/finanzas', (req, res) => {
    if (!req.session.loggedin) return res.redirect('/login');
    
    db.query("SELECT nombre, precio_compra, precio_venta, (precio_venta - precio_compra) as margen FROM inventario ORDER BY margen DESC LIMIT 5", (err, rMargenes) => {
        db.query("SELECT p.nombre, SUM(dv.cantidad) as unidades FROM detalle_ventas dv JOIN inventario p ON dv.producto_id = p.id GROUP BY p.nombre ORDER BY unidades DESC LIMIT 5", (err, rMas) => {
            db.query("SELECT p.nombre, SUM(dv.cantidad) as unidades FROM detalle_ventas dv JOIN inventario p ON dv.producto_id = p.id GROUP BY p.nombre ORDER BY unidades ASC LIMIT 5", (err, rMenos) => {
                db.query("SELECT SUM(total) as total_ventas, AVG(total) as promedio FROM ventas", (err, rGral) => {
                    db.query("SELECT id, nombre_completo, telefono, correo FROM clientes ORDER BY nombre_completo ASC", (err, rClientes) => {
                        db.query("SELECT DISTINCT categoria FROM inventario WHERE estado = 'activo' AND categoria IS NOT NULL AND categoria != '' ORDER BY categoria ASC", (err, rCat) => {
                            db.query("SELECT id, sku, nombre, categoria FROM inventario WHERE estado = 'activo' ORDER BY nombre ASC", (err, rProd) => {
                                res.render('finanzas', { 
                                    totalVentas: (rGral && rGral[0].total_ventas) || 0, 
                                    ticketPromedio: (rGral && rGral[0].promedio) || 0, 
                                    mejoresMargenes: rMargenes || [], 
                                    masVendidos: rMas || [], 
                                    menosVendidos: rMenos || [],
                                    listaClientes: rClientes || [],
                                    listaCategorias: rCat ? rCat.map(c => c.categoria) : [],
                                    listaProductos: rProd || []
                                });
                            });
                        });
                    });
                });
            });
        });
    });
});

app.get('/datos-estadisticas', (req, res) => {
    // Ajustamos las consultas para garantizar que siempre traigan los últimos datos y solo ventas exitosas
    const qLineal = "SELECT DATE_FORMAT(fecha, '%d/%m') as dia, SUM(total) as total FROM ventas WHERE estado = 'activo' OR estado = 'completado' GROUP BY dia, DATE(fecha) ORDER BY DATE(fecha) ASC LIMIT 10";
    const qPie = "SELECT i.categoria as label, SUM(dv.cantidad) as value FROM detalle_ventas dv JOIN inventario i ON dv.producto_id = i.id GROUP BY i.categoria";
    const qHisto = "SELECT total FROM ventas WHERE estado = 'activo' OR estado = 'completado'";
    const qScatter = "SELECT (i.precio_venta - i.precio_compra) as x, SUM(dv.cantidad) as y, i.nombre as label FROM detalle_ventas dv JOIN inventario i ON dv.producto_id = i.id GROUP BY i.id";

    db.query(qLineal, (err, r1) => {
        db.query(qPie, (err, r2) => {
            db.query(qHisto, (err, r3) => {
                db.query(qScatter, (err, r4) => {
                    res.json({ 
                        lineal: r1 || [], 
                        pie: r2 || [], 
                        histo: r3 || [], 
                        scatter: r4 || [] 
                    });
                });
            });
        });
    });
});

// --- API: ESTADÍSTICAS POR CLIENTE ---
app.get('/api/estadisticas/cliente/:id', (req, res) => {
    const clienteId = req.params.id;

    const sqlResumen = `
        SELECT 
            c.puntos_acumulados AS puntos_disponibles,
            COALESCE(SUM(CASE WHEN v.estado = 'activo' THEN v.total ELSE 0 END), 0) AS total_gastado,
            COALESCE(AVG(CASE WHEN v.estado = 'activo' THEN v.total END), 0) AS ticket_promedio,
            COALESCE(SUM(CASE WHEN v.estado = 'activo' THEN v.puntos_usados ELSE 0 END), 0) AS puntos_usados,
            COUNT(CASE WHEN v.estado = 'activo' THEN 1 END) AS ventas_activas,
            COUNT(CASE WHEN v.estado != 'activo' THEN 1 END) AS ventas_canceladas
        FROM clientes c
        LEFT JOIN ventas v ON v.cliente_id = c.id
        WHERE c.id = ?
        GROUP BY c.id
    `;

    const sqlCompras = `
        SELECT 
            v.id, v.fecha, v.total, v.metodo_pago, v.estado, v.puntos_usados,
            GROUP_CONCAT(CONCAT(i.nombre, ' (x', dv.cantidad, ')') SEPARATOR ', ') AS productos
        FROM ventas v
        LEFT JOIN detalle_ventas dv ON dv.venta_id = v.id
        LEFT JOIN inventario i ON i.id = dv.producto_id
        WHERE v.cliente_id = ?
        GROUP BY v.id
        ORDER BY v.fecha DESC
    `;

    const sqlFavoritos = `
        SELECT i.nombre, i.precio_venta
        FROM favoritos f
        INNER JOIN inventario i ON i.id = f.producto_id
        WHERE f.cliente_id = ?
    `;

    db.query(sqlResumen, [clienteId], (err, resumenRows) => {
        if (err) return res.status(500).json({ error: err.message });

        db.query(sqlCompras, [clienteId], (err, comprasRows) => {
            if (err) return res.status(500).json({ error: err.message });

            db.query(sqlFavoritos, [clienteId], (err, favoritosRows) => {
                if (err) return res.status(500).json({ error: err.message });

                res.json({
                    resumen: (resumenRows && resumenRows[0]) || {},
                    compras: comprasRows || [],
                    favoritos: favoritosRows || []
                });
            });
        });
    });
});

// --- API: ESTADÍSTICAS POR CATEGORÍA / PRODUCTO ---
app.get('/api/estadisticas/producto', (req, res) => {
    const { categoria, productoId } = req.query;

    let filtroInv = "WHERE i.estado = 'activo'";
    const params = [];

    if (productoId && productoId !== 'todos') {
        filtroInv += " AND i.id = ?";
        params.push(productoId);
    } else if (categoria && categoria !== 'todas') {
        filtroInv += " AND i.categoria = ?";
        params.push(categoria);
    }

    const sqlVentas = `
        SELECT 
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN dv.cantidad * dv.precio_unitario ELSE 0 END), 0) AS ingresos,
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN dv.cantidad * (dv.precio_unitario - i.precio_compra) ELSE 0 END), 0) AS ganancia,
            COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN dv.cantidad ELSE 0 END), 0) AS unidades
        FROM inventario i
        LEFT JOIN detalle_ventas dv ON dv.producto_id = i.id
        LEFT JOIN ventas v ON v.id = dv.venta_id AND v.estado = 'activo'
        ${filtroInv}
    `;

    const sqlStock = `SELECT COALESCE(SUM(i.stock), 0) AS stock FROM inventario i ${filtroInv}`;
    const sqlRating = `SELECT AVG(r.calificacion) AS rating FROM resenas r INNER JOIN inventario i ON i.id = r.producto_id ${filtroInv}`;
    const sqlFavs = `SELECT COUNT(f.id) AS favoritos FROM favoritos f INNER JOIN inventario i ON i.id = f.producto_id ${filtroInv}`;
    const sqlSerie = `
        SELECT DATE_FORMAT(v.fecha, '%d/%m') AS dia, COALESCE(SUM(dv.cantidad), 0) AS unidades
        FROM ventas v
        INNER JOIN detalle_ventas dv ON dv.venta_id = v.id
        INNER JOIN inventario i ON i.id = dv.producto_id
        ${filtroInv} AND v.estado = 'activo'
        GROUP BY DATE_FORMAT(v.fecha, '%d/%m'), DATE(v.fecha)
        ORDER BY DATE(v.fecha) ASC
    `;

    db.query(sqlVentas, params, (err, ventasRows) => {
        if (err) return res.status(500).json({ error: err.message });

        db.query(sqlStock, params, (err, stockRows) => {
            if (err) return res.status(500).json({ error: err.message });

            db.query(sqlRating, params, (err, ratingRows) => {
                if (err) return res.status(500).json({ error: err.message });

                db.query(sqlFavs, params, (err, favRows) => {
                    if (err) return res.status(500).json({ error: err.message });

                    db.query(sqlSerie, params, (err, serieRows) => {
                        if (err) return res.status(500).json({ error: err.message });

                        res.json({
                            kpis: {
                                ingresos: (ventasRows && ventasRows[0].ingresos) || 0,
                                ganancia: (ventasRows && ventasRows[0].ganancia) || 0,
                                unidades: (ventasRows && ventasRows[0].unidades) || 0,
                                stock: (stockRows && stockRows[0].stock) || 0,
                                rating: (ratingRows && ratingRows[0].rating) || null,
                                favoritos: (favRows && favRows[0].favoritos) || 0
                            },
                            serie: serieRows || []
                        });
                    });
                });
            });
        });
    });
});


app.get('/', (req, res) => {
    res.redirect('/tienda');
});

app.post('/login/recuperar', (req, res) => {
    const { username } = req.body;

    db.query('SELECT id, correo, nombre FROM usuarios WHERE username = ?', [username], (err, results) => {
        if (err || results.length === 0) {
            return res.redirect('/login?errorRecuperar=true');
        }

        const usuario = results[0];
        const nuevaPassword = Math.floor(10000000 + Math.random() * 90000000).toString();

        // 1. Actualizar en DB
        db.query('UPDATE usuarios SET password = ? WHERE id = ?', [nuevaPassword, usuario.id], (err2) => {
            if (err2) return res.redirect('/login?error=true');

            // 2. Enviar Correo
            const mailOptions = {
                from: '"Fashion Beauty - Soporte" <angel.vazquez.esqueda@gmail.com>',
                to: usuario.correo,
                subject: 'Tu nueva contraseña - Fashion Beauty',
                html: `<p>Hola <b>${usuario.nombre}</b>,</p>
                       <p>Has solicitado recuperar tu acceso. Tu nueva contraseña es: <b>${nuevaPassword}</b></p>
                       <p>Usa esta contraseña para ingresar al sistema.</p>`
            };

            transporter.sendMail(mailOptions, (error) => {
                if (error) console.log("Error enviando correo:", error);
                res.redirect('/login?exitoRecuperar=true');
            });
        });
    });
});


// 🚀 ENCENDIDO DEL SERVIDOR
app.listen(3000, () => {
    console.log(' Servidor Fashion Beauty listo y corriendo en http://localhost:3000');
});