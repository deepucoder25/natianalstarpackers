# Putting the website on the server (FTP only)

Nothing is installed or restarted on the server. It needs PHP 8.2 or newer.

## 1. Check the server, once

Upload `deploy/check.php` to the website folder (often `public_html`), open `https://your-domain/check.php`, note the result and delete the file.
Required: PHP 8.2+, `intl`, `mbstring`, `gd` with WebP, `mysqli` (or `sqlite3`), and a writable folder.

## 2. Build on your computer

1. In `.env` set `SITE_URL=https://your-domain`.

   For a site in a folder, include it: `SITE_URL=https://your-domain/folder/`. The addresses below then start with `/folder/`, and the server rule is `try_files $uri $uri/ /folder/index.php?$args;` inside `location /folder/`.
2. Check the business details in `app/Config/Site.php`.
3. `npm run build`

## 3. Upload

Upload **everything inside** `release/` to the website folder, including `.htaccess` (turn on "show hidden files" in the FTP program). Upload right after building, before running `npm start`.

Safer, if the hosting lets you write one level above the website folder: upload `release/site-app` there (keep the name `site-app`). It is then out of reach from the web.

## 4. Content and the admin login

At the first visit the server creates its own database and fills it with the content of the build. Blog, gallery and reviews work without any setup.

For the admin panel on the server (enquiries from visitors arrive there), create a login once:

1. Open `https://your-domain/api/v1/install`.
2. Enter the setup key (the text in `deploy/setup-key.txt` on your computer).
3. Choose the admin username and password (12+ characters).

To use MySQL instead of the built-in database, open this page before any other page of the site and enter the MySQL details there.

If pages still show an error, set `site-app` and `site-app/writable` to 755 or 775 in the FTP program. The reason is in `site-app/writable/logs`.

## If an address does not work

The pages are plain files, but `/api/...`, `/blog/...`, `/gallery/`, `/reviews/` and `/sitemap.xml` must reach `index.php`.
Apache and LiteSpeed do this through `.htaccess`. On pure Nginx it depends on the host's settings, which FTP cannot change.
If `/api/v1/health` shows the server's own "404", ask the host to add: `try_files $uri $uri/ /index.php?$args;`

## Updating

1. Add posts, photos or reviews in the admin panel on your computer.
2. `npm run build`
3. Upload what is inside `update/` (only the changed files), or everything inside `release/`.
4. `npm run uploaded`

`config.local.php` (made on the server), the database and uploaded pictures are not in `release/`, so they are not overwritten.

What travels with a build: published posts, categories, the media library, approved reviews, redirects and the saved contact details. Not included: drafts, enquiries, admin logins and email addresses of reviewers.

Only items you changed on your computer since the last upload are written on the server. Something you delete on your computer is deleted there too. Enquiries, visitor reviews and anything added in the admin panel of the server stay. If the same item was edited in both places, the edit from your computer wins.

Always build on the computer that has the full content (`data/` and `storage/`), because these folders are not in git.

Posts, gallery photos and reviews added in the admin panel of the server appear on `/blog/`, `/gallery/` and `/reviews/` at once. The blog cards on the home page are fixed at build time, from the data on your computer.

## Backup and restore

- Sign in as owner and open `https://your-domain/api/v1/admin/backup`. Keep the downloaded file private: it holds customer details.
- Copy the uploaded pictures by FTP from `api/v1/media/file/`.
- To restore into an empty database: open `/api/v1/install`, enter the setup key and choose the backup file. Upload the pictures back by FTP.

Do a test restore before you rely on it.

## Forgotten password

Open `/api/v1/install`, enter the setup key, your username and a new password.

## Security notes

- Use HTTPS. The sign-in cookie is sent only over HTTPS on a live site.
- Never share or commit `config.local.php` or `deploy/setup-key.txt`.
- Delete `check.php` after use.

## Rollback

Keep the previous `release/` folder (copy it somewhere safe before each new build). If an update goes wrong, upload that older copy over the live files. The database and the uploaded pictures are not part of `release/`, so a rollback does not touch them. If a new version changed the database structure, restore the backup you took before the update (see above).
