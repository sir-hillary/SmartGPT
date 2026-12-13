# SmartGPT frontend

## Backend configuration

The frontend sends all API requests to relative `/api/*` paths through Axios.
Set `VITE_SERVER_URL` to the backend origin for the environment being built:

```env
# Local development
VITE_SERVER_URL=http://localhost:3000

# Render backend (replace the placeholder with the real service URL)
VITE_SERVER_URL=https://REPLACE_WITH_RENDER_BACKEND_URL.onrender.com
```

The value may include a trailing slash; the frontend removes trailing slashes
before constructing requests. Authentication remains raw JWT authorization via
the `Authorization` request header. The frontend does not use authentication
cookies or `withCredentials`.

When the backend is hosted on Render, it must allow the deployed frontend
origin through CORS and allow the `Authorization` header, `Content-Type`, the
existing HTTP methods, and `OPTIONS` preflight requests.

## Development

Install dependencies and run the Vite development server with the existing
package scripts.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Babel](https://babeljs.io/) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.
