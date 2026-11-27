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
    const re = new RegExp(`\\b${motNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`); 
  }
  for (const mot of MOTS_ILLEGAUX) {
    const motNorm = normaliser(mot);
    const re = new RegExp(`\\b${motNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
  }
}
