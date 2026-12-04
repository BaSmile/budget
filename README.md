# Budget de la maison 💰

> Pour une IA ou un développeur qui reprend le projet : lire d’abord [`AGENTS.md`](AGENTS.md) et [`docs/JOURNAL.md`](docs/JOURNAL.md).

Un budget **base zéro** (la méthode YNAB : chaque dirham a un job), fait pour deux.
**Papa** gère tout le budget. **Maman** voit seulement les enveloppes partagées (Courses, Gasoil…) : ce qu’il reste, combien par jour, et elle ajoute une dépense en deux gestes.

| Accueil (Papa) | Vue de Maman | Ajouter une dépense |
|---|---|---|
| ![Accueil](docs/accueil.png) | ![Maman](docs/maman.png) | ![Ajout](docs/ajout.png) |

| Budget | Rapports |
|---|---|
| ![Budget](docs/budget.png) | ![Rapports](docs/rapports.png) |

Démo sans serveur (fausses données) : https://claude.ai/artifact/N6Bd7Q6QWjfZyVpX8fPtrW

## Comment ça marche

```
 Téléphone de Papa ──┐
                     ├──►  Cloudflare Worker « budget »  ──►  Base D1 « budget-db »
 Téléphone de Maman ─┘     budget.nanoushouse.com              (enveloppes, opérations, comptes)
 Raccourci iPhone / SMS banque ──► /api/quick        Tableau du frigo ──► /api/board
```

- **Une seule adresse :** `https://budget.nanoushouse.com`. Sur iPhone : Partager → « Sur l’écran d’accueil », et l’app s’ouvre comme une vraie application.
- **Les données sont dans Cloudflare D1** (une base SQLite). Elles se synchronisent toutes les 15 s entre les téléphones, et l’app marche aussi hors connexion.
- **Gratuit :** tout tient dans l’offre gratuite de Cloudflare. Aucun abonnement.
- **Chaque modification poussée sur GitHub est mise en ligne automatiquement**, comme pour frigo-board.

---

## Installation pas à pas (sans ligne de commande)

### 1. Mettre l’app en ligne

1. Va sur [dash.cloudflare.com](https://dash.cloudflare.com), puis **Workers & Pages → Create → Import a repository**.
2. Choisis le dépôt **budget** (GitHub est déjà connecté depuis frigo-board).
3. Le nom du projet doit rester **`budget`**. Laisse la commande de build vide. Pour la commande de déploiement, mets `npx wrangler deploy`, puis lance le déploiement.

Au premier déploiement, Cloudflare :
- crée tout seul la base de données **`budget-db`** ;
- branche l’adresse **`budget.nanoushouse.com`**, avec le certificat (ton domaine est déjà chez Cloudflare) ;
- donne aussi une adresse de secours : `https://budget.bassim-raji.workers.dev`.

Les tables de la base se créent toutes seules à la première visite.

### 2. Le code de configuration (une seule fois)

Dans Cloudflare, va sur **Workers & Pages → budget → Settings → Variables and Secrets → Add** :
- Type **Secret**
- Nom `SETUP_TOKEN`
- Valeur : un long code de ton choix (ex. généré par ton gestionnaire de mots de passe)

Ce code sert **uniquement** à créer le premier compte (le tien, administrateur). Une fois ton compte créé, il ne sert plus à rien : tu peux le supprimer.

### 3. Créer ton compte

Ouvre **https://budget.nanoushouse.com**, puis tape le code de configuration, ton prénom (« Papa »), ton identifiant et ton mot de passe (8 caractères minimum). Tes catégories sont déjà là : Découvert, Thermomix, Maison, Crèche, Courses, Gasoil, abonnements…

### 4. Inviter Maman

**Réglages → Famille → ＋ Inviter** → « Maman » → **Copier le lien**, puis envoie-le sur WhatsApp. Le lien marche 7 jours, une seule fois. Elle choisit elle-même son identifiant et son mot de passe.

### 5. Le premier mois

1. **Opérations → ＋ Compte** : crée tes vrais comptes avec leur solde du jour. L’argent arrive dans « À assigner ».
2. **Budget** → touche une catégorie → **Objectif** :
   - *Chaque mois* : mettre X de côté chaque mois (Maison, Crèche, abonnements, crédit Thermomix)
   - *Remplir à* : avoir X disponible chaque mois, en complétant seulement ce qui manque (Courses, Gasoil)
   - *Pour une date* : atteindre X avant une date, avec le montant mensuel calculé pour toi (Aïd, vacances, rentrée)
3. **🔁 Prélèvement automatique** pour les débits fixes : l’opération se crée toute seule le jour prévu.
4. **💳 C’est un crédit** pour le Thermomix et le découvert : l’app affiche le reste à payer et le mois de fin.
5. **👥 Partager avec la famille** pour chaque enveloppe que Maman doit voir (Courses et Gasoil le sont déjà).
6. Le jour de la paie : sur l’accueil, **⚡ Remplir les objectifs**.

---

## Automatisations

### 📱 Raccourci iPhone « J’ai dépensé » (Siri, bouton Action, ou étiquette NFC sur le frigo)

**Réglages → Automatisations → ＋ Clé** → *Ajout rapide*, au nom de la personne qui utilise ce téléphone. Puis dans l’app **Raccourcis** :

1. *Demander une entrée* (Nombre) → « Combien ? »
2. *Choisir dans le menu* → Courses / Gasoil / …
3. *Obtenir le contenu de l’URL* :
   - URL `https://budget.nanoushouse.com/api/quick`, méthode **POST**
   - En-tête `Authorization` = `Bearer bt_…` (ta clé)
   - Corps JSON : `amount` = *Entrée demandée*, `category` = *Élément du menu*
4. *Afficher le résultat* → « Courses : il reste 1 240 DH ».

### 🏦 SMS de la banque → dépense automatique

Dans Raccourcis → **Automatisation** → *Message* → « Le message contient » `MAD` → *Exécuter immédiatement*. L’action est *Obtenir le contenu de l’URL* (POST) avec le JSON `{"text": <Message>}`.
L’app lit le montant et le marchand, devine la catégorie (« MARJANE… » → Courses) et range la dépense dans **« À valider »**.

### 🧊 Tableau du frigo

Crée une clé *Tableau du frigo* (lecture seule). Le Worker frigo-board peut alors lire `GET https://budget.nanoushouse.com/api/board` avec l’en-tête `Authorization: Bearer bt_…`. La réponse donne les enveloppes partagées, ce qu’il reste, et un montant par jour.

---

## Qui voit quoi

| | Papa (administrateur) | Maman (membre) |
|---|---|---|
| Accueil | À assigner, alertes, enveloppes, prélèvements à venir | Grandes cartes : ce qu’il reste, DH/jour, ＋ dépense |
| Budget, objectifs | ✓ | — |
| Opérations | Toutes, comptes, « À valider » | Les siennes et celles des enveloppes partagées |
| Rapports | ✓ | — |

C’est **le serveur** qui filtre : le téléphone de Maman ne reçoit jamais les catégories privées ni le salaire. Tu peux la passer administratrice à tout moment (Réglages → Famille).

## Sauvegardes

- **Réglages → Données → Exporter** : une sauvegarde complète en JSON, ou un CSV pour Excel.
- Cloudflare D1 garde aussi 30 jours d’historique (Time Travel), donc on peut revenir en arrière en cas d’erreur.

## Si ça coince

- **Le déploiement échoue sur la base de données :** crée-la à la main dans **Storage & Databases → D1 → Create** avec le nom `budget-db`. Copie son ID, ajoute la ligne `database_id = "…"` sous `database_name` dans `wrangler.toml` (modifiable sur GitHub avec le crayon), puis valide. Cloudflare redéploie tout seul.
- **`budget.nanoushouse.com` ne répond pas :** dans **budget → Settings → Domains & Routes**, vérifie que le domaine personnalisé est bien là. Sinon, ajoute-le avec **+ Add → Custom domain**. L’adresse `…workers.dev` marche en attendant.
- **« Code de configuration incorrect » :** vérifie le secret `SETUP_TOKEN` (le nom exact, et le type Secret), puis réessaie après le redéploiement.
- **Un téléphone garde l’ancienne version :** ferme l’app et rouvre-la. Si ça ne suffit pas, change `CACHE` dans `public/sw.js`.
