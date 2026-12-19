# Web Dashers

This repository contains the GitHub Pages version of Web Dashers.

## Publish with GitHub Pages

1. Create a **Public** GitHub repository named `web-dashers`.
2. Copy the contents of this folder into the repository root (the `index.html`, `assets/`, `.nojekyll`, and `README.md` items must be at the top level).
3. Commit and push the files to the `main` branch.
4. In GitHub, open **Settings → Pages**.
5. Under **Build and deployment**, choose **Deploy from a branch**.
6. Select branch **main** and folder **/(root)**, then click **Save**.
7. Wait for the Pages deployment to finish. The site address will be shown on the Pages settings screen, usually `https://YOUR-USERNAME.github.io/web-dashers/`.

## Important notes

- Do not upload only `index.html`; the entire `assets/` folder is required.
- Keep the directory structure inside `assets/` unchanged.
- The `.nojekyll` file tells GitHub Pages to publish the asset tree as-is.
- Imported songs are stored locally in each visitor's browser and are not uploaded to GitHub.
- The level archive/search integration still depends on its external Hugging Face service, and the online level audio library remains local to each visitor.

## Local testing

For a simple local server, open a terminal in this folder and run:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000/` in your browser. Opening `index.html` directly as a `file://` URL may not work because browser fetch/XHR requests need an HTTP server.
