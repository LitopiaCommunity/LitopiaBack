# LitopiaBack

API du site [litopia.fr](https://litopia.fr) (NestJS 9) : identité des joueurs, connexion par
Discord, candidatures et votes, bot Discord, liens avec le serveur Minecraft (AMP).
Elle est servie sous `/api` ; la documentation Swagger est sur `/api`.

Licence : [AGPL-3.0](LICENSE).

## Prérequis

- Node.js 22 (`engines` dans `package.json`)
- PostgreSQL 16
- une application Discord (OAuth2 + bot) pour la connexion et le bot

## Installation

```bash
npm ci
cp .env.exemple .env   # puis remplir les valeurs (voir « Configuration »)
```

## Base de données : migrations

Le schéma n'est **jamais** synchronisé au démarrage : il ne change que par les migrations
de `src/database/migrations`. Avant le premier lancement, puis après chaque `git pull` :

```bash
npm run migration:run       # applique les migrations en attente
npm run migration:revert    # annule la dernière
```

Pour changer le schéma : modifier les entités, puis
`npm run migration:generate` (relire le fichier produit, le renommer) et `npm run migration:run`.

En Docker, `docker-entrypoint.sh` applique les migrations avant de lancer l'API
(`RUN_DB_MIGRATIONS=false` pour l'éviter).

Une base créée avant les migrations (par `synchronize`, comme sur l'ancien serveur) est acceptée :
la migration `InitSchema` y est seulement enregistrée comme appliquée.

## Lancer

```bash
npm run start:dev    # développement, rechargement à chaud
npm run build && npm run start:prod
```

## Vérifier

```bash
npm run lint         # vérifie (npm run lint:fix corrige)
npm test             # tests unitaires et d'intégration (Postgres en mémoire, pg-mem)
npm run build
```

La CI (`.github/workflows/tests.yml`) lance les trois sur chaque pull request ; l'image Docker
n'est construite que s'ils passent.

## Configuration

Toutes les variables sont dans [`.env.exemple`](.env.exemple). Celles qui demandent attention :

| Variable | Obligatoire | Effet |
| --- | --- | --- |
| `PRODUCTION` | non | `true` en production. Seuls `true`, `1`, `yes`, `on` comptent comme vrai. |
| `SESSION_SECRET` | **oui en production** | Signe le cookie de session. Au moins 32 caractères (`openssl rand -base64 48`). Absent ou trop court en production : l'API refuse de démarrer. Le changer déconnecte tout le monde. |
| `JWT_PRIVATE_KEY` | non | Clé qui signe les jetons pour les autres API (voir plus bas). Absente en production : `/api/auth/token` et `/api/.well-known/jwks.json` répondent 503, le reste fonctionne. Hors production : clé jetable. |
| `GAME_SERVER_URL`, `GAME_SERVER_TOKEN` | non | Flux du serveur Minecraft (voir plus bas). L'une des deux vide : fonction éteinte, l'API répond `serverOnline: false`. |
| `JWT_ISSUER` | non | `iss` des jetons ; `https://litopia.fr` par défaut. |

### Sessions

Les sessions sont gardées dans la table `sessions` de Postgres (elles survivent aux
redémarrages) et durent 30 jours. Le cookie est `HttpOnly`, `SameSite=Strict` et, en
production, `Secure`. TLS se termine au proxy (Traefik) : l'API fait confiance à un proxy
(`trust proxy` = 1) pour savoir que la requête d'origine était en HTTPS ; sans proxy qui envoie
`X-Forwarded-Proto: https`, aucun cookie n'est posé en production.

## Serveur Minecraft : joueurs connectés et statistiques

Le mod LitopiaFabricPlugin expose un flux d'évènements (SSE) ; l'API s'y connecte
(`GAME_SERVER_URL` + `/events`, jeton `GAME_SERVER_TOKEN`) et se reconnecte seule. Le code est dans
`src/game-server`.

- À l'arrivée et au départ d'un joueur, toutes ses statistiques sont enregistrées dans
  `player_world_stats` (une ligne par joueur et par monde) et `lastActivity` de son compte avance.
- Entre les deux, le mod n'envoie que les statistiques qui ont changé (toutes les 2 s). L'API les
  fusionne en mémoire avec les statistiques complètes et écrit le résultat en base une fois par minute
  au plus. Avec un mod antérieur à la 2.1, seuls distance, blocs cassés et temps de jeu sont en direct.

| Route publique | Contenu |
| --- | --- |
| `GET /api/game-server/players` | Nombre et liste des joueurs connectés |
| `GET /api/game-server/players/stream` | La même chose en direct (SSE, évènement `players`) |
| `GET /api/minecraft-users/:uuid/stats` | Statistiques d'un joueur (`?world=` pour une autre saison), à jour pendant qu'il joue |
| `GET /api/minecraft-users/:uuid/stats/stream` | Ses statistiques en direct (SSE, évènement `stats`) |

Le premier évènement `stats` contient toutes les entrées de `minecraft:custom` et `minecraft:mined`,
les suivants seulement celles qui ont changé (toujours des totaux). Le navigateur les fusionne avec ce
qu'il a déjà ; si `world` change, il repart de zéro : l'évènement contient alors de nouveau tout.

Les deux routes de statistiques donnent aussi `vitals` : la vie et l'armure du joueur à l'instant
(`health`, `maxHealth`, `armor`, en points du jeu). Elles ne sont jamais enregistrées : `vitals` vaut
`null` dès que le joueur n'est plus connecté, et toujours avec un mod antérieur à la 2.2.

Les comptes masqués (`HIDDEN_ROLES`) ne sont visibles que de l'équipe. Pour les autres visiteurs,
leurs statistiques répondent 404 et ils ne sont ni listés ni comptés parmi les joueurs connectés. Un
changement de rôle est pris en compte dans la minute, y compris sur les flux déjà ouverts.

Chaque joueur connecté porte `guest` : `true` s'il n'a aucun compte sur le site (un invité). Un compte
masqué n'est pas un invité. Les comptes sont lus une fois par minute et gardés en mémoire, sans requête
par joueur ni par visiteur : un compte créé pendant la partie est donc pris en compte dans la minute.
Tant que cette liste n'a pas pu être lue, `guest` vaut `false` ; ensuite, la dernière liste lue sert.

Sans Minecraft : mettre `GAME_SERVER_URL=http://127.0.0.1:8110` et un `GAME_SERVER_TOKEN` quelconque
dans `.env`, puis lancer `node --env-file=.env tools/faux-serveur-de-jeu.mjs` (deux joueurs inventés).

## Jetons pour les autres API Litopia

L'archive et le jeu (LitopiaElytra) identifient un joueur sans partager de secret avec ce site.

1. Le navigateur du joueur connecté demande un jeton, avec son cookie de session :
   `GET /api/auth/token?audience=archive` (ou `elytra`) → `{ "token": "…", "expiresIn": 600 }`.
   Sans session : 401. Audience inconnue : 400.
2. Il l'envoie au service : `Authorization: Bearer <token>`.
3. Le service vérifie la signature avec les clés publiques de
   `https://litopia.fr/api/.well-known/jwks.json`.

Le jeton est un JWT ES256 valable 10 minutes. En-tête : `alg: ES256`, `kid`. Contenu :

| Champ | Valeur |
| --- | --- |
| `iss` | `JWT_ISSUER` (`https://litopia.fr`) |
| `aud` | `archive` ou `elytra` |
| `sub` | identifiant Discord du joueur |
| `name` | pseudo Discord |
| `role` | rôle Litopia (`ghost`, `candidate`, `litopien`, `litogod`…, voir `UserRole`) |
| `iat`, `exp` | émission et expiration (secondes) |

### Générer la clé

```bash
openssl ecparam -name prime256v1 -genkey -noout \
  | openssl pkcs8 -topk8 -nocrypt \
  | base64 | tr -d '\n'
```

La sortie (une ligne) va dans `JWT_PRIVATE_KEY`. La garder secrète : qui l'a peut se faire passer
pour n'importe quel joueur auprès des autres services. Changer de clé change le `kid` : les jetons
déjà émis (10 minutes au plus) ne sont plus acceptés.

### Vérifier un jeton dans un service

Avec [`jose`](https://github.com/panva/jose) (Node) :

```ts
import { createRemoteJWKSet, jwtVerify } from 'jose';

const jwks = createRemoteJWKSet(
  new URL('https://litopia.fr/api/.well-known/jwks.json'),
);

const { payload } = await jwtVerify(token, jwks, {
  issuer: 'https://litopia.fr',
  audience: 'archive', // l'audience de CE service, jamais celle d'un autre
  algorithms: ['ES256'],
});
// payload.sub : identifiant Discord ; payload.role : rôle Litopia
```

Toujours imposer l'algorithme, l'émetteur et l'audience. `createRemoteJWKSet` garde les clés en
cache et les recharge quand un `kid` inconnu arrive.

## Rôles

`@UseGuards(RolesGuard)` et `@Roles(...)` (`src/auth/guards`) réservent une route à des rôles
Litopia (`STAFF_ROLES` = LitoGods et fondateurs) : 401 sans session, 403 avec un autre rôle.

## Déploiement

Chaque tag git construit l'image `ghcr.io/litopiacommunity/litopia-back:<tag>` (et `latest` sur
`main`), après lint, tests et build (`.github/workflows/docker-image.yml`). Elle est déployée par
le dépôt EpiceaInfra (Ansible, Docker Compose derrière Traefik, port 3000).
