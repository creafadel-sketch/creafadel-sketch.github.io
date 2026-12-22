# Fadel Crea · Photos

Plateforme de vente de photos d'événement pour Fadel Crea Consulting (même principe que samaynataal.com).

Après un mariage, un séminaire ou une cérémonie, Fadel importe l'album. Les invités scannent le QR code (ou ouvrent le lien WhatsApp), voient les aperçus filigranés, choisissent leurs photos, paient par Wave ou Orange Money, puis téléchargent les originaux HD sans filigrane.

## Ce que fait la plateforme

**Côté invités (téléphone, sans compte)**
- Page d'accueil : code de l'événement, galeries publiques, « Retrouver ma commande » (référence + téléphone).
- Galerie `/g/<code>` : aperçus filigranés, albums (Cérémonie, Invités, Soirée…), code PIN facultatif, sélection des photos, visionneuse plein écran.
- Prix : à la photo, packs (ex. 5 photos 8 000 F), toute la galerie. Le meilleur prix est calculé automatiquement.
- Commande `/commande/<réf>` : montant, référence, paiement Wave / Orange Money, bouton WhatsApp « J'ai payé ». La page se met à jour seule dès que le paiement est confirmé, puis affiche les téléchargements HD.
- Galeries « photos offertes » : téléchargement HD gratuit, sans paiement.

**Côté Fadel (`/admin`, mot de passe)**
- Créer une galerie : titre, type, date, lieu, code, PIN, prix, packs, publication.
- Importer les photos par glisser-déposer. L'aperçu filigrané (FADEL CREA · APERÇU + FC.) et la vignette sont créés dans le navigateur ; l'original part tel quel dans un stockage privé.
- Albums, photo de couverture, suppression.
- Partage : lien, QR code (PNG haute définition), message WhatsApp prêt, affiche A4 à imprimer.
- Commandes : confirmer un paiement reçu, annuler, renvoyer le lien au client sur WhatsApp.
- Statistiques : encaissé, en attente, ventes par mois et par galerie, photos les plus vendues, export Excel (CSV).

## Sécurité des originaux

- Les originaux HD sont dans R2 sous `o/…`, jamais servis directement : `/media/` ne sert que les aperçus et vignettes filigranés.
- Un original ne sort que par `/api/dl/<réf>/<photo>` avec une signature HMAC qui expire (72 h par défaut), seulement si la commande est payée et contient cette photo.
- Les pages de commande ont un jeton secret dans le lien.

## Paiement

- **Phase 1 (prête)** : le client paie Wave ou Orange Money au numéro de Fadel avec la référence de commande, prévient sur WhatsApp, Fadel clique « Confirmer » dans `/admin`. Si Fadel a un lien marchand Wave Business, le mettre dans `WAVE_LINK` (bouton « Payer avec Wave »).
- **Phase 2 (prévue, à tester avec un vrai compte)** : paiement Wave automatique via l'API Wave Checkout. Il suffit d'ajouter les secrets `WAVE_API_KEY` et `WAVE_WEBHOOK_SECRET` et de déclarer l'adresse `https://<domaine>/api/webhooks/wave` dans le portail Wave Business. La commande passe alors en « payée » toute seule.

## Mise en ligne (Cloudflare, gratuit pour démarrer)

1. Créer un compte gratuit sur dash.cloudflare.com.
2. **R2** → activer R2, créer un bucket nommé `fadelcrea-photos`.
3. **D1** → créer une base `fadelcrea-photos`, ouvrir sa console et coller le contenu de `schema.sql`. Copier l'identifiant de la base dans `wrangler.toml` (`database_id`).
4. **Workers** → Créer → « Importer un dépôt Git » → choisir ce dépôt, dossier racine `plateforme-photos`. Chaque modification fusionnée sur GitHub se déploie toute seule.
5. Dans le Worker → Paramètres → Variables et secrets, ajouter les secrets `ADMIN_PASSWORD` (mot de passe de `/admin`) et `SIGNING_SECRET` (une longue phrase aléatoire, à ne jamais changer ensuite).
6. Optionnel : acheter un domaine (ex. fadelcrea.com) et lier `photos.fadelcrea.com` au Worker (Paramètres → Domaines).

En ligne de commande, l'équivalent :

```
npm install
npx wrangler r2 bucket create fadelcrea-photos
npx wrangler d1 create fadelcrea-photos        # copier l'id dans wrangler.toml
npx wrangler d1 execute fadelcrea-photos --remote --file schema.sql
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SIGNING_SECRET
npx wrangler deploy
```

## Coûts Cloudflare

Gratuit jusqu'à 10 Go de photos et 100 000 visites par jour. Au-delà, le stockage coûte 0,015 $ par Go et par mois (environ 9 F CFA), sans frais de téléchargement. Exemple : 100 Go de photos ≈ 1,35 $ par mois.

## Tester en local

```
npm install
printf 'ADMIN_PASSWORD=test1234\nSIGNING_SECRET=dev-secret\n' > .dev.vars
npx wrangler d1 execute fadelcrea-photos --local --file schema.sql
npx wrangler dev
```

Puis ouvrir http://localhost:8787 et http://localhost:8787/admin.

## Fichiers

- `src/worker.js` : API, sécurité, téléchargements, paiement Wave.
- `public/` : pages (accueil, galerie, commande, admin, affiche), `style.css` (charte Fadel Crea : encre #111110, os #F3EEE6, orange #FF5A1F, Archivo Black / Archivo / Instrument Serif).
- `schema.sql` : base de données (événements, albums, photos, commandes).
