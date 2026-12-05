# Limites Spotify

## Direct

La programmation linéaire s’appuie sur la file JSON et joue les enregistrements autorisés configurés. Le relais `Highway to Hell` demande ses propres fichiers audio. Sans source disponible, le direct reste silencieux. Le moteur de grille est indépendant du fournisseur. `SPOTIFY_SHARED_RADIO` est à `false` par défaut. La distribution Spotify en direct demande une autorisation explicite et un nouveau transport. La valeur de configuration seule ne peut déclencher une diffusion Spotify. Spotify interdit notamment le webcasting non interactif, l’usage public ou commercial visé par sa politique, la synchronisation avec des contenus visuels et le mixage de pistes. [Spotify Developer Policy](https://developer.spotify.com/policy)

## Écoute éditoriale

Dans Studio, un bloc Spotify accepte une référence officielle de type morceau, album ou playlist. L’utilisateur affiche le lecteur Spotify puis déclenche sa lecture dans celui-ci. Le lecteur ADHD.FM se met en pause à l’ouverture. Aucun fichier audio Spotify ni métadonnée récupérée via Spotify n’est archivé par l’application. Les termes des widgets s’appliquent aux lecteurs embarqués. [Spotify Embeds](https://developer.spotify.com/documentation/embeds), [Spotify Widget Terms](https://developer.spotify.com/documentation/embeds/terms)

## Connexion facultative

Déclarez l’URI exacte `SPOTIFY_REDIRECT_URI` dans le tableau de bord Spotify, avec HTTPS ou une adresse IP loopback en HTTP pour la mise au point. Renseignez `SPOTIFY_CLIENT_ID` et une valeur aléatoire `SPOTIFY_SESSION_SECRET` d’au moins 32 caractères. Utilisez la même origine pour le site et le callback.

PKCE, état temporaire, jetons chiffrés, rafraîchissement et lecture des périphériques sont prévus côté serveur. Le scope actuel `user-read-playback-state` permet la consultation de périphériques. La connexion ne transfère aucune lecture à Spotify. Le transport SDK ou Connect interactif doit être configuré et testé avant activation. Aucune connexion Spotify avec un compte réel n’a été vérifiée pour ce MVP. [OAuth PKCE](https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow), [Web Playback SDK](https://developer.spotify.com/documentation/web-playback-sdk/tutorials/getting-started)

Le SDK nécessite un compte Premium. Spotify applique un accès restreint en Development Mode, avec un propriétaire Premium et jusqu’à cinq utilisateurs authentifiés par application. Le quota étendu requiert une demande approuvée. Consulter les conditions en vigueur avant une ouverture publique. [Spotify Quota Modes](https://developer.spotify.com/documentation/web-api/concepts/quota-modes), [Web API quota updates](https://developer.spotify.com/blog/2026-07-23-web-api-quota-updates)

## Flux récent privé

`SPOTIFY_RECENT_MODE=true` active la sélection privée sur l’origine exacte de son callback Spotify. Reliez le compte autorisé depuis **Recent stream** et reconnectez-le si vous l’aviez associé avant l’ajout de la lecture dans le navigateur. Ce mode demande `user-read-recently-played`, `user-read-playback-state`, `user-modify-playback-state` et `streaming`. Le Web Playback SDK fait de l’onglet un appareil Spotify Connect. Il reçoit uniquement le jeton d’accès de la session connectée. Le jeton de rafraîchissement reste côté serveur dans le cookie chiffré. La lecture demande Spotify Premium. [Web Playback SDK](https://developer.spotify.com/documentation/web-playback-sdk/reference), [Permissions Spotify](https://developer.spotify.com/documentation/web-api/concepts/scopes)

La page indique l’état de la connexion Spotify et les permissions requises. Une fois connecté, le navigateur mélange l’historique Spotify pour produire la sélection. Le suivi se suspend quand l’onglet est masqué, respecte les délais `Retry-After` et s’arrête quand on quitte ce mode. Les écoutes ne sont pas enregistrées et n’alimentent pas la grille publique. La lecture se lance par un clic explicite dans le lecteur global ADHD.FM ou sur un appareil choisi. Le retour au direct déconnecte le lecteur Spotify de l’onglet. [Conditions de la plateforme Spotify](https://developer.spotify.com/terms), [Limites de l’API](https://developer.spotify.com/documentation/web-api/concepts/rate-limits)

### Vercel

Dans **Settings → Environment Variables**, ajoutez ces variables à l’environnement **Production**, puis redéployez. Utilisez un secret aléatoire distinct de celui du développement local.

| Variable | Valeur |
| --- | --- |
| `SPOTIFY_CLIENT_ID` | Client ID affiché dans le tableau de bord Spotify |
| `SPOTIFY_REDIRECT_URI` | `https://adhd-fm.vercel.app/api/spotify/callback` |
| `SPOTIFY_SESSION_SECRET` | Chaîne aléatoire d’au moins 32 caractères |
| `SPOTIFY_RECENT_MODE` | `true` |

Ajoutez cette URI de retour exacte dans les paramètres de l’application Spotify. En Development Mode, autorisez le compte Spotify de l’auditeur si nécessaire. [Redirections Spotify](https://developer.spotify.com/documentation/web-api/concepts/redirect_uri), [Variables Vercel](https://vercel.com/docs/environment-variables/managing-environment-variables)

