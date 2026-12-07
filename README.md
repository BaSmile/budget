# Budget de la maison 💰

> Pour une IA ou un développeur qui reprend le projet : lire d’abord [`AGENTS.md`](AGENTS.md) et [`docs/JOURNAL.md`](docs/JOURNAL.md).

Un budget **base zéro** (la méthode YNAB : chaque dirham a un job), fait pour deux.
**Papa** gère le budget de la famille. **Maman** a **son propre budget, privé** : ses comptes, ses revenus, ses catégories, qu’elle renomme, ajoute ou supprime comme elle veut. Personne d’autre ne le voit, pas même l’administrateur. En plus, elle voit les enveloppes partagées de la famille (Courses, Gasoil…) : ce qu’il reste, combien par jour, et elle y ajoute une dépense en deux gestes.

| Accueil (Papa) | Accueil de Maman | Le budget privé de Maman | Ajouter une dépense |
|---|---|---|---|
| ![Accueil](docs/accueil.png) | ![Maman](docs/maman.png) | ![Budget de Maman](docs/maman-budget.png) | ![Ajout](docs/ajout.png) |

| Budget | Rapports |
|---|---|
| ![Budget](docs/budget.png) | ![Rapports](docs/rapports.png) |

Démo sans serveur (fausses données) : https://claude.ai/artifact/N6Bd7Q6QWjfZyVpX8fPtrW

## Comment ça marche

```
 Téléphone de Papa ──┐
                     ├──►  Cloudflare Worker « budget »  ──►  Base D1 « budget-db »
 Téléphone de Maman ─┘     budget.bassim-raji.workers.dev      (enveloppes, opérations, comptes)
 Raccourci iPhone / SMS banque ──► /api/quick        Tableau du frigo ──► /api/board
```

- **Une seule adresse :** `https://budget.bassim-raji.workers.dev`. Sur iPhone : Partager → « Sur l’écran d’accueil », et l’app s’ouvre comme une vraie application.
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
- donne l’adresse de l’app : **`https://budget.bassim-raji.workers.dev`**.

L’app est **uniquement pour la famille** : elle n’est reliée à aucun autre site ni domaine.

Les tables de la base se créent toutes seules à la première visite.

### 2. Le code de configuration (une seule fois)

Dans Cloudflare, va sur **Workers & Pages → budget → Settings → Variables and Secrets → Add** :
- Type **Secret**
- Nom `SETUP_TOKEN`
- Valeur : un long code de ton choix (ex. généré par ton gestionnaire de mots de passe)

Ce code sert **uniquement** à créer le premier compte (le tien, administrateur). Une fois ton compte créé, il ne sert plus à rien : tu peux le supprimer.

### 3. Créer ton compte

Ouvre **https://budget.bassim-raji.workers.dev**, puis tape le code de configuration, ton prénom (« Papa »), ton identifiant et ton mot de passe (8 caractères minimum). Tes catégories sont déjà là : Découvert, Thermomix, Maison, Crèche, Courses, Gasoil, abonnements…

### 4. Inviter Maman

**Réglages → Famille → ＋ Inviter** → « Maman » → **Copier le lien**, puis envoie-le sur WhatsApp. Le lien marche 7 jours, une seule fois. Elle choisit elle-même son identifiant et son mot de passe.

À sa première connexion, elle trouve son budget privé déjà prêt, avec des catégories de départ (Restaurants & cafés, Transport, Téléphone, Vêtements, Soins & bien-être, Loisirs, Cadeaux, Imprévus, Projets) et deux comptes (« Mon compte », « Mes espèces »). Elle les change dans **Réglages → Mes catégories** ou **Mon budget → touche une catégorie**. Si elle supprime une catégorie déjà utilisée, l’app lui demande où ranger ses opérations.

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
   - URL `https://budget.bassim-raji.workers.dev/api/quick`, méthode **POST**
   - En-tête `Authorization` = `Bearer bt_…` (ta clé)
   - Corps JSON : `amount` = *Entrée demandée*, `category` = *Élément du menu*
4. *Afficher le résultat* → « Courses : il reste 1 240 DH ».

### 🏦 SMS de la banque → dépense automatique

Dans Raccourcis → **Automatisation** → *Message* → « Le message contient » `MAD` → *Exécuter immédiatement*. L’action est *Obtenir le contenu de l’URL* (POST) avec le JSON `{"text": <Message>}`.
L’app lit le montant et le marchand, devine la catégorie (« MARJANE… » → Courses) et range la dépense dans **« À valider »**.

### 🧊 Tableau du frigo

Crée une clé *Tableau du frigo* (lecture seule). Le Worker frigo-board peut alors lire `GET https://budget.bassim-raji.workers.dev/api/board` avec l’en-tête `Authorization: Bearer bt_…`. La réponse donne les enveloppes partagées, ce qu’il reste, et un montant par jour.

---

## Qui voit quoi

| | Papa (administrateur) | Maman (membre) |
|---|---|---|
| Budget de la famille | Tout : À assigner, catégories, objectifs, comptes, rapports | Seulement les enveloppes partagées : ce qu’il reste, + dépense |
| Budget privé de Maman | **Rien** (ni catégories, ni montants, ni opérations) | Tout : ses comptes, ses revenus, À assigner, ses catégories, ses rapports |
| Ajouter une dépense | Dans le budget de la famille | Dans son budget, ou dans une enveloppe partagée (payée alors depuis un compte de la famille, ex. Espèces) |

C’est **le serveur** qui filtre : le téléphone de Papa ne reçoit jamais le budget de Maman, et celui de Maman ne reçoit jamais les catégories privées de la famille ni le salaire.
À savoir : les données sont rangées dans la base Cloudflare de ton compte. L’app ne te les montre pas, mais quelqu’un qui ouvre la base directement dans Cloudflare pourrait les lire.

## Sauvegardes

- **Réglages → Données → Exporter** : une sauvegarde complète en JSON, ou un CSV pour Excel.
- Cloudflare D1 garde aussi 30 jours d’historique (Time Travel), donc on peut revenir en arrière en cas d’erreur.

## Si ça coince

- **Le déploiement échoue sur la base de données :** crée-la à la main dans **Storage & Databases → D1 → Create** avec le nom `budget-db`. Copie son ID, ajoute la ligne `database_id = "…"` sous `database_name` dans `wrangler.toml` (modifiable sur GitHub avec le crayon), puis valide. Cloudflare redéploie tout seul.
- **L’adresse ne répond pas :** dans **Workers & Pages → budget → Settings → Domains & Routes**, vérifie que **workers.dev** est activé.
- **« Code de configuration incorrect » :** vérifie le secret `SETUP_TOKEN` (le nom exact, et le type Secret), puis réessaie après le redéploiement.
- **Un téléphone garde l’ancienne version :** ferme l’app et rouvre-la. Si ça ne suffit pas, change `CACHE` dans `public/sw.js`.
