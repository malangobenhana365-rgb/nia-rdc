import express from "express";
import cors from "cors";
import path from "path";
import { fileURLToPath } from "url";
import { pool } from "./db.js";
import { v2 as cloudinary } from "cloudinary";
import bcrypt from "bcrypt";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import compression from "compression";

const app = express();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(compression());
app.use(cors());

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false, message: { error: "Trop de tentatives. Réessayez dans 15 minutes." } });
const generalLimiter = rateLimit({ windowMs: 1 * 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false, message: { error: "Trop de requêtes. Veuillez patienter." } });
const annonceLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 15, standardHeaders: true, legacyHeaders: false, message: { error: "Trop d'annonces publiées. Réessayez plus tard." } });

app.use(generalLimiter);
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

const MOTS_IMMOBILIER = [
  "maison", "duplex", "appartement", "villa", "terrain", "parcelle",
  "immeuble", "résidence", "résidentiel", "résidentielle", "lotissement",
  "promoteur", "bien immobilier", "agence immobilière", "immobilier",
  "immobilière", "locatif", "locative", "cadastre", "foncier",
  "propriété immobilière", "vente immobilière"
];

const MOTS_ILLEGAUX = [
  "drogue", "drogues", "cocaine", "cocaïne", "héroïne", "heroine",
  "marijuana", "cannabis", "crack", "mdma", "ecstasy", "fentanyl",
  "méthamphétamine", "methamphetamine",
  "arme à feu", "armes à feu", "pistolet", "revolver", "kalachnikov",
  "munitions", "explosif", "grenade",
  "prostitution", "escorte sexuelle", "call-girl",
  "faux billet", "faux billets", "fausse carte", "faux passeport",
  "faux diplôme", "faux documents", "faux papiers",
  "terrorisme", "terroriste"
];

function normaliser(texte) {
  return (texte || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function detecterMotsInterdits(titre, description) {
  const texte = normaliser((titre || "") + " " + (description || ""));
  for (const mot of MOTS_IMMOBILIER) {
    const motNorm = normaliser(mot);
    const re = new RegExp(`\\b${motNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
    if (re.test(texte)) return { type: "immobilier", mot };
  }
  for (const mot of MOTS_ILLEGAUX) {
    const motNorm = normaliser(mot);
    const re = new RegExp(`\\b${motNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
    if (re.test(texte)) return { type: "illegal", mot };
  }
  return null;
}

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

async function uploadImage(base64) {
  try {
    if (!base64 || !base64.startsWith("data:image")) return "";
    const result = await cloudinary.uploader.upload(base64, { folder: "nia_rdc" });
    return result.secure_url;
  } catch (e) {
    return "";
  }
}

async function preparerUnivers() {
  try {
    await pool.query(`ALTER TABLE annonces ADD COLUMN IF NOT EXISTS univers VARCHAR(30) NOT NULL DEFAULT 'location'`);
    await pool.query(`ALTER TABLE annonces ADD COLUMN IF NOT EXISTS etat_objet VARCHAR(40)`);
    await pool.query(`ALTER TABLE annonces ADD COLUMN IF NOT EXISTS avenue TEXT`);
    await pool.query(`ALTER TABLE annonces ADD COLUMN IF NOT EXISTS numero_parcelle TEXT`);
    await pool.query(`ALTER TABLE annonces DROP COLUMN IF EXISTS periode`);
    await pool.query(`ALTER TABLE annonces DROP CONSTRAINT IF EXISTS annonces_occasion_nos_periodes_check`);
    await pool.query(`CREATE INDEX IF NOT EXISTS annonces_univers_idx ON annonces(univers)`);
    console.log("✅ Séparation des univers prête.");
  } catch (error) {
    console.error("⚠️ Migration univers non appliquée :", error.message);
  }
}

app.post("/auth/register", authLimiter, async (req, res) => {
  try {
    const { telephone, password } = req.body;
    if (!telephone || !password) return res.status(400).json({ error: "Champs manquants." });

    const userExist = await pool.query("SELECT id FROM users WHERE telephone = $1", [telephone]);
    if (userExist.rows.length > 0) return res.status(400).json({ error: "Ce numéro est déjà utilisé." });

    const nupAleatoire = "NUP-" + Math.floor(1000 + Math.random() * 9000);
    const hashedPassword = await bcrypt.hash(password, 10);

    const newUser = await pool.query(
      "INSERT INTO users (telephone, password, nup, accepted_terms) VALUES ($1, $2, $3, TRUE) RETURNING id, telephone, nup",
      [telephone, hashedPassword, nupAleatoire]
    );
    res.json({ success: true, user: newUser.rows[0] });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post("/auth/login", authLimiter, async (req, res) => {
  try {
    const { telephone, password } = req.body;
    const result = await pool.query("SELECT * FROM users WHERE telephone = $1", [telephone]);
    if (result.rows.length === 0) return res.status(400).json({ error: "Utilisateur introuvable." });

    const match = await bcrypt.compare(password, result.rows[0].password);
    if (!match) return res.status(400).json({ error: "Mot de passe incorrect." });

    res.json({
      success: true,
      user: { id: result.rows[0].id, telephone: result.rows[0].telephone, nup: result.rows[0].nup, is_admin: result.rows[0].is_admin }
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete("/auth/delete-account", async (req, res) => {
  try {
    await pool.query("DELETE FROM users WHERE id = $1", [req.body.user_id]);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

async function getAdvertListByUniverse(univers = "location") {
  const query = `
    SELECT a.*, u.nup as proprietaire_nup,
           COALESCE(JSON_AGG(JSON_BUILD_OBJECT('id', ai.id, 'url', ai.image_url)) FILTER (WHERE ai.id IS NOT NULL), '[]') as images
    FROM annonces a
    LEFT JOIN users u ON a.user_id = u.id
    LEFT JOIN annonce_images ai ON a.id = ai.annonce_id
    WHERE a.univers = $1
    GROUP BY a.id, u.nup
    ORDER BY a.is_vip DESC, a.created_at DESC;
  `;
  const result = await pool.query(query, [univers]);
  return result.rows;
}

app.get("/feed", async (req, res) => {
  try { res.json(await getAdvertListByUniverse("location")); }
  catch (e) { res.json([]); }
});

app.get("/api/feed", async (req, res) => {
  try { res.json(await getAdvertListByUniverse("location")); }
  catch (e) { res.json([]); }
});

app.get("/marketplace/feed", async (req, res) => {
  try { res.json(await getAdvertListByUniverse("occasion")); }
  catch (e) { res.json([]); }
});

app.post("/annonces", annonceLimiter, async (req, res) => {
  try {
    let { user_id, titre, description, prix, devise, ville, commune, quartier, telephone, statut, is_vip, images_base64 } = req.body;

    const violation = detecterMotsInterdits(titre, description);
    if (violation) {
      const msg = violation.type === "immobilier"
        ? `Les annonces immobilières ne sont pas autorisées sur cette plateforme (mot détecté : "${violation.mot}").`
        : `Votre annonce contient un contenu interdit (mot détecté : "${violation.mot}"). Publication refusée.`;
      return res.status(400).json({ error: msg });
    }

    const fields = await pool.query(
      `INSERT INTO annonces (user_id, titre, description, prix, devise, ville, commune, quartier, telephone, statut, is_vip, univers, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'location', NOW()) RETURNING id`,
      [user_id || null, titre, description, prix || 0, devise || '$', ville || 'Lubumbashi', commune || '', quartier || '', telephone, statut || 'disponible', is_vip || false]
    );

    const id = fields.rows[0].id;
    if (images_base64 && Array.isArray(images_base64)) {
      for (let b64 of images_base64) {
        const url = await uploadImage(b64);
        if (url) await pool.query("INSERT INTO annonce_images (annonce_id, image_url) VALUES ($1, $2)", [id, url]);
      }
    }
    res.json({ success: true, id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post("/marketplace/annonces", annonceLimiter, async (req, res) => {
  try {
    const { user_id, titre, prix, devise, etat_objet, statut, telephone, description, ville, commune, quartier, avenue, numero_parcelle, images_base64 } = req.body;

    const contact = String(telephone || "").trim();
    const adresseRenseignee = [ville, commune, quartier, avenue, numero_parcelle]
      .some((partie) => String(partie || "").trim());
    if (!contact || !adresseRenseignee) {
      return res.status(400).json({ error: "Le numéro de contact et l’adresse sont obligatoires." });
    }

    const violation = detecterMotsInterdits(titre, description);
    if (violation && violation.type === "illegal") {
      return res.status(400).json({ error: `Contenu interdit détecté : "${violation.mot}".` });
    }

    const result = await pool.query(
      `INSERT INTO annonces (user_id, titre, description, prix, devise, ville, commune, quartier, avenue, numero_parcelle, telephone, statut, is_vip, univers, etat_objet, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, FALSE, 'occasion', $13, NOW()) RETURNING id`,
      [user_id || null, String(titre || "").trim() || null, description || '', prix ?? 0, devise || '$', ville || '', commune || '', quartier || '', avenue || '', numero_parcelle || '', contact, statut || 'disponible', etat_objet || 'Bon état']
    );

    const id = result.rows[0].id;
    if (Array.isArray(images_base64)) {
      for (const b64 of images_base64.slice(0, 5)) {
        const url = await uploadImage(b64);
        if (url) await pool.query("INSERT INTO annonce_images (annonce_id, image_url) VALUES ($1, $2)", [id, url]);
      }
    }

    res.json({ success: true, id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get("/splash.html", (req, res) => res.sendFile(path.join(__dirname, "splash.html")));
app.use(express.static(__dirname, { index: false }));

app.get("/", (req, res) => {
  if (req.query.enter === "1") return res.sendFile(path.join(__dirname, "index.html"));
  return res.sendFile(path.join(__dirname, "splash.html"));
});

app.get("/index.html", (req, res) => res.sendFile(path.join(__dirname, "index.html")));

const PORT = process.env.PORT || 5000;
preparerUnivers().finally(() => app.listen(PORT, () => console.log(`Serveur opérationnel v2 sur le port ${PORT}`)));
