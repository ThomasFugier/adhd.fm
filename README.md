# ADHD.FM

Radio indépendante, presse musicale et magazine d’écoute. Le MVP tourne en local avec une file de diffusion JSON et un Studio éditorial sur SQLite. La programmation et les articles fournis sont fictifs.

## Démarrer

Node.js 22.13+ est requis.

```sh
npm ci
npm run dev -- --hostname 127.0.0.1
```

Ouvrez [ADHD.FM](http://127.0.0.1:3000) pour consulter la grille, la presse et le magazine. **Listen to radio** rejoint la grille dans le lecteur du bas. Sur mobile, le chevron ouvre ses commandes et sa pochette en plein écran.

Le serveur initialise `.radio-data/radio.sqlite` à la première lecture. Réglez `RADIO_DB_PATH` pour séparer des environnements ou placer la base sur un volume persistant.

Sur Vercel, reliez un stockage **Vercel Blob privé** au projet. Le Studio conserve son catalogue SQLite dans ce stockage. Si aucun stockage n’est relié, la démo hébergée utilise SQLite en mémoire.

## Studio

Copiez `.env.example` dans `.env.local` et renseignez `STUDIO_ADMIN_USER`, `STUDIO_ADMIN_PASSWORD` (12 caractères minimum) et `STUDIO_SESSION_SECRET` (32 caractères minimum). Redémarrez le serveur et ouvrez [Studio](http://127.0.0.1:3000/studio). Aucun compte de production ou mot de passe par défaut n’est livré.

- **Radio** gère les émissions, leurs programmateurs et un modèle de grille. Le bouton **Schedule as JSON** enregistre une copie du modèle avec une date de départ UTC. Les heures affichées sur le site sont en Europe/Paris.
- **Press et Magazine** gèrent les contenus, images par URL, blocs réorganisables, brouillons et publication programmée en UTC.
- **Bibliothèque** gère les morceaux, leur pochette, durée, artiste, album, label, genre et référence Spotify.
- **Comptes** attribue les rôles Édition, Journalisme et Programmation avec leurs périmètres respectifs.

En production, ouvrez le Studio éditorial depuis **Spotify account** après vous être connecté avec le compte Spotify propriétaire. Le Studio en production doit être servi en HTTPS, avec une base persistante et sauvegardée. L’intégration Spotify est facultative. Consultez [les limites Spotify](SPOTIFY_LIMITATIONS.md).

## File de diffusion JSON

Déposez un fichier `.json` par journée ou créneau dans `.radio-data/queue/`. Le dossier est créé automatiquement. `RADIO_QUEUE_DIR` permet de choisir un autre emplacement. Le Studio liste les fichiers chargés et les erreurs détectées.

Partez de [l’exemple de diffusion](examples/diffusion.json) ou d’un export du Studio pour retrouver les identifiants `trackId` et `showId`. Indiquez `startsAt` avec un décalage explicite ou `Z`, puis ordonnez les passages par heure. Un passage commence à la fin du précédent, sauf si son propre `startsAt` fixe une heure ultérieure. Un `audioUrl` HTTPS ou local comme `/audio/morceau.mp3` permet de fournir un enregistrement autorisé. Ajoutez les fichiers audio locaux sous `public/audio/` avant de démarrer le serveur. Les fichiers JSON sont vérifiés en ordre alphabétique et un fichier en conflit avec un fichier déjà chargé est signalé dans Studio.

## Radio Spotify

**Listen to radio** rejoint la rotation partagée de la station. L’horloge du serveur choisit le même morceau et sa position pour tous les auditeurs. L’ordre est mélangé de façon déterministe à chaque cycle. Le lecteur suit les changements de morceau en restant dans l’onglet. Choisir un morceau dans un article bascule le même lecteur en mode à la demande. **Back to radio** reprend au point en cours.

**Radio Studio** permet au propriétaire de créer ses playlists, d’ajouter des morceaux et de sélectionner la playlist du direct. **Save playlists** enregistre la bibliothèque dans Vercel Blob. Sélectionnez **Set live** avant d’enregistrer pour mettre une autre playlist en direct. Les lecteurs déjà actifs utilisent la nouvelle sélection au changement de titre. [radio-playlist.json](radio-playlist.json) alimente la bibliothèque initiale. Le champ `live` désigne la playlist active. Chaque morceau contient son titre, son artiste, son lien Spotify et sa durée au format `3:08` ou `3:08.320`. La rotation initiale reprend les titres de la [playlist ADHD.FM](https://open.spotify.com/playlist/0bDLK5QkdnxG7ckq0yrQqt).

### Importer une playlist Spotify

Collez le lien Spotify d’une playlist dont vous êtes propriétaire ou collaborateur dans **Import Spotify playlist**, puis cliquez sur **Import into Master Playlist**. Lors du premier import, autorisez la lecture de la playlist sur Spotify et confirmez l’import au retour. Le Studio récupère toutes les pages, écarte les doublons par identifiant de morceau et enregistre la Master Playlist dans Vercel Blob. Vous pouvez ensuite la sélectionner pour le direct avec **Set live**.

### Activer Radio Studio

1. Connectez Spotify sur le site et ouvrez **Spotify account**. Dépliez **Spotify account ID** et utilisez cette valeur pour `SPOTIFY_RADIO_ADMIN_ACCOUNT_ID` dans les variables Vercel de Production.
2. Reliez un [stockage Vercel Blob privé](https://vercel.com/docs/vercel-blob/private-storage) à l’environnement Production du projet, puis redéployez une fois.
3. **Radio Studio** apparaît dans **Spotify account** pour le compte Spotify sélectionné. Les deux adresses Studio sont privées sur le site hébergé.

En l’absence de stockage Blob, la synchronisation Spotify est facultative. Avec `RADIO_PLAYLIST_SOURCE=spotify` et l’autorisation du propriétaire de la playlist, le serveur recharge ses titres depuis Spotify. Il garde la liste en cache pendant une minute et utilise les durées Spotify pour synchroniser les lecteurs. Les mises à jour sont prises en compte pendant la diffusion aux changements de titre.

Pour activer la synchronisation, arrêtez le serveur de développement et lancez `node --env-file=.env.local scripts/authorize-radio.mjs`. Ouvrez l’adresse affichée et connectez le compte qui possède la playlist ou peut la modifier. Le callback local indiqué dans `.env.local` doit être enregistré pour l’application Spotify.

Le script vérifie l’accès à la playlist et écrit `SPOTIFY_RADIO_REFRESH_TOKEN` dans le fichier local ignoré `.env.spotify-radio`. Ajoutez cette valeur et `RADIO_PLAYLIST_SOURCE=spotify` dans les variables du projet Vercel pour Production avec le même `SPOTIFY_CLIENT_ID`, puis redéployez. Pour un essai local, ajoutez les deux variables dans `.env.local`. Si Spotify révoque le jeton ou qu’il expire, relancez l’autorisation.

## Compte Spotify

Configurez l’application Spotify et définissez `SPOTIFY_RECENT_MODE=true` dans `.env.local` ou les variables du projet Vercel. Ouvrez le site depuis la même origine que le callback enregistré. Sur **Spotify account** (`/recent`), cliquez sur **Link your Spotify account** pour connecter un compte Premium ou sur **Reconnect for playback** pour compléter ses permissions. **Disconnect Spotify** met fin à la session. [Documentation d’intégration](SPOTIFY_LIMITATIONS.md#compte-spotify)

## Vérifier

```sh
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Playwright démarre le build de production en local sur le port 3086, avec sa propre base. Utilisez `PLAYWRIGHT_CHANNEL=chrome` pour Chrome installé, ou `RADIO_TEST_URL` pour un serveur déjà démarré. [Architecture et modèle de données](ARCHITECTURE.md).

## Identité graphique

Ouvrez [Generative Lab](http://127.0.0.1:3000/lab) pour explorer les sept familles, personnaliser leurs palettes et exporter un PNG ou une configuration JSON. Les presets sont enregistrés dans le navigateur. Les compositions de l’antenne dépendent de l’émission et celles du magazine dépendent du dossier.

La sauvegarde locale de l’interface précédente est dans `.backups/hors-onde-v1.zip`. Elle contient les sources et les visuels avec leur arborescence. Pour la relancer, extrayez-la dans un dossier séparé et lancez `npm ci`, puis `npm run dev`.

