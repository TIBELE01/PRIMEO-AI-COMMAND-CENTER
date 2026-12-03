import { notFound } from "next/navigation";

// Toute adresse inconnue de l'espace privé aboutit ici : la 404 s'affiche alors dans la coquille
// (not-found.tsx du segment) au lieu d'une page nue.
export default function UnknownPage() {
  notFound();
}
