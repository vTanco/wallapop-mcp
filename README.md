<div align="center">

# wallapop-mcp

**Wallapop dentro de Claude.** Busca en toda España, haz estudios de precio en un minuto,<br>
comprueba a los vendedores y negocia por chat, sin salir de la conversación.

[![npm](https://img.shields.io/npm/v/@vtanco/wallapop-mcp?color=13c1ac&label=npm)](https://www.npmjs.com/package/@vtanco/wallapop-mcp)
[![license](https://img.shields.io/badge/license-MIT-13c1ac)](LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A520-13c1ac)](https://nodejs.org)
[![MCP](https://img.shields.io/badge/Model_Context_Protocol-server-13c1ac)](https://modelcontextprotocol.io)

[Qué hace](#qué-hace) · [Instalación](#instalación) · [Iniciar sesión](#iniciar-sesión) · [Herramientas](#herramientas) · [Configuración](#configuración) · [English](#english)

</div>

---

> [!NOTE]
> Proyecto **no oficial**, sin relación con Wallapop. Usa la API interna de la web, que puede cambiar en cualquier momento. Úsalo con cabeza y respetando las condiciones de uso de Wallapop.

## Qué hace

Pídeselo a Claude (o a cualquier cliente MCP) con tus palabras:

| Tú dices | Lo que pasa |
|---|---|
| *"Haz un estudio de mercado de la Fujifilm X100VI en toda España"* | Busca todas las variantes del nombre, descarta accesorios y precios cebo, y te da la mediana y los cuartiles por estado, una guía de oferta y los mejores anuncios para negociar |
| *"¿Es fiable el vendedor de este anuncio?"* | Valoración, número de reseñas, ventas, antigüedad y denuncias recibidas |
| *"Escríbele preguntando cuántos disparos tiene"* | Abre el chat con el vendedor y envía el mensaje, aunque nunca hayáis hablado |
| *"¿Me ha contestado alguien?"* | Solo los chats pendientes, con sus últimos mensajes |
| *"Ofrécele 1.450 €"* | Envía la oferta desde la app, con la protección de Wallapop |

<details>
<summary><b>Ejemplo real de estudio de mercado</b></summary>

```text
Fujifilm X100VI · toda España · 204 anuncios → 42 son la cámara
  Como nueva   n=28   mediana 1.650 €   cuartil bajo 1.580 €
  Nueva        n=4    mediana 1.815 €
  Buen estado  n=4    mediana 1.580 €

Guía: abrir en 1.430–1.530 €, buen cierre 1.580 €, no pasar de 1.650 €

Candidatos
  1.550 € Santurtzi   58 días · 47 favoritos · ★4,9 con 45 reseñas · a 126 km → ofrecer 1.430 €
  1.400 € Alcobendas  683 días · ★5 con 22 reseñas                           → ofrecer 1.370 €

Alertas
  1.290 € "con fallo hot mirror"  precio muy por debajo del resto
  1.500 € vendedor sin reseñas ni ventas
  5 €     "Edición Limitada"      precio cebo, fuera de las estadísticas
```

</details>

## Instalación

Necesitas **Node.js 20 o superior**.

**Claude Code**

```bash
claude mcp add wallapop -- npx -y @vtanco/wallapop-mcp
```

**Claude Desktop, Cursor y otros clientes.** Añade esto a su configuración de servidores MCP (en Claude Desktop: *Ajustes → Desarrollador → Editar configuración*):

```json
{
  "mcpServers": {
    "wallapop": {
      "command": "npx",
      "args": ["-y", "@vtanco/wallapop-mcp"],
      "env": {
        "WALLAPOP_DEFAULT_LAT": "40.4168",
        "WALLAPOP_DEFAULT_LNG": "-3.7038"
      }
    }
  }
}
```

Sin iniciar sesión ya puedes buscar, estudiar precios y consultar anuncios y vendedores.

## Iniciar sesión

Para chatear, ofertar o gestionar favoritos, el MCP usa la sesión de tu navegador. **Tu contraseña nunca pasa por él.**

1. Entra en [es.wallapop.com](https://es.wallapop.com) con tu cuenta (vale también con Google o Apple).
2. Instala la extensión [Cookie-Editor](https://cookie-editor.com) y, con Wallapop abierto, pulsa **Export → JSON**.
3. Guarda las cookies con un comando:

```bash
pbpaste | npx -y @vtanco/wallapop-mcp import-cookies
```

En Linux usa `xclip -o` y en Windows `Get-Clipboard` en lugar de `pbpaste`, o pásale un fichero: `npx -y @vtanco/wallapop-mcp import-cookies cookies.json`.

4. Reinicia tu cliente MCP.

Las cookies se guardan en `~/.wallapop-mcp/cookies.json` con permisos solo para tu usuario. La sesión se renueva sola cada hora y dura semanas; cuando caduque, repite los pasos 2 y 3.

> [!WARNING]
> Esas cookies dan acceso a tu cuenta. No las pegues en chats, issues ni repositorios. Si se te escapan, cierra la sesión en Wallapop y vuelve a entrar.

## Herramientas

#### Buscar y analizar (sin login)

| Herramienta | Para qué |
|---|---|
| `market_study` | Estudio de precios de un producto en una llamada: estadísticas por estado, guía de oferta, candidatos con motivos y alertas |
| `search_products` | Búsqueda con filtros de categoría, precio, ubicación, radio y orden |
| `scan_products` | Varias búsquedas a la vez, sin duplicados y con aviso de posibles estafas |
| `get_listing` | Ficha completa de un anuncio |
| `get_seller` | Vendedor: ★ media, reseñas, puntuación 0–100, ventas, compras y denuncias |
| `list_categories` | Categorías y sus ids |

#### Chat y compras (con login)

| Herramienta | Para qué |
|---|---|
| `start_conversation` | Escribir a un vendedor por primera vez |
| `get_unread` | Chats que esperan tu respuesta, con sus últimos mensajes |
| `list_conversations` · `get_messages` | Bandeja de entrada y conversación completa |
| `send_message` | Responder en un chat existente |
| `make_offer` | Enviar una oferta de compra (si la aceptan, se paga) |
| `favorite_listing` · `unfavorite_listing` | Favoritos |
| `get_saved_searches` · `create_saved_search` · `delete_saved_search` | Alertas de búsqueda |
| `server_status` · `refresh_session` | Estado de la sesión |

> [!TIP]
> Pide a tu asistente que **te enseñe cada mensaje y oferta antes de enviarlos**. Las herramientas que escriben están marcadas como no idempotentes para que los clientes MCP pidan confirmación.

## Configuración

Todo es opcional. Usa variables de entorno en la configuración de tu cliente MCP, o un fichero `~/.wallapop-mcp/.env` (tienes una plantilla en [`.env.example`](.env.example)).

| Variable | Por defecto | Qué hace |
|---|---|---|
| `WALLAPOP_DEFAULT_LAT` · `WALLAPOP_DEFAULT_LNG` | Barcelona | Punto desde el que se busca |
| `WALLAPOP_DEFAULT_DISTANCE_KM` | `50` | Radio de `search_products` (`market_study` usa 1.500 km, toda España) |
| `WALLAPOP_PICKUP_LAT` · `WALLAPOP_PICKUP_LNG` | — | Tu punto de recogida: distancias en los estudios y control de ofertas en mano |
| `WALLAPOP_PICKUP_RADIUS_KM` | — | Hasta dónde irías a recoger en persona |
| `WALLAPOP_COOKIES_FILE` | `~/.wallapop-mcp/cookies.json` | Cookies de sesión |
| `WALLAPOP_CONFIG_DIR` | `~/.wallapop-mcp` | Carpeta de configuración y sesión |
| `WALLAPOP_RATE_DELAY_MS` | `600` | Pausa mínima entre peticiones; sé amable con Wallapop |
| `WALLAPOP_BROWSER` | `auto` | Navegador de respaldo (`chrome`, `msedge`, `chromium`, `off`) |

## Cómo funciona

- **Búsqueda y fichas:** la API v3 que usa la web, con la página del anuncio como respaldo y, en último caso, un Chrome oculto.
- **Sesión:** la cookie de la web se canjea por un token de acceso que dura una hora y se renueva solo.
- **Chat:** igual que la web: se abre la conversación del anuncio y los mensajes se publican por su canal de tiempo real.
- **Estudio de mercado:** cada variante del nombre se busca con los cuatro órdenes, porque Wallapop limita los resultados de cada lista. Solo se queda con títulos que contienen el modelo exacto (`X100VI` sí, `X100V` no), lee ficha y vendedor de los 60 más baratos y calcula cuartiles por estado.

## Desarrollo

```bash
git clone https://github.com/vTanco/wallapop-mcp.git
cd wallapop-mcp
npm install
npm test            # compila y ejecuta los tests
npm run inspector   # prueba las herramientas en el MCP Inspector
```

**Publicar una versión:** `npm version patch` (o `minor`) y `git push --follow-tags`. GitHub Actions pasa los tests y publica en npm con firma de procedencia, sin tokens.

Se agradecen las issues y los PR. Si Wallapop cambia algo y una herramienta deja de funcionar, abre una issue con el error que devuelve; nunca incluyas tus cookies.

## Créditos

Basado en [WallpopMCP](https://github.com/AdeiTamayo/WallpopMCP) de **Adei Tamayo**, que hizo el trabajo de ingeniería inversa inicial. Este fork añade el inicio de sesión con cookies, el primer mensaje a vendedores, la valoración de vendedores, `market_study`, `get_unread` y la instalación con `npx`.

Licencia [MIT](LICENSE).

---

## English

**wallapop-mcp** is an unofficial [MCP](https://modelcontextprotocol.io) server for Wallapop, the Spanish second-hand marketplace. It lets Claude or any MCP client search all of Spain, run one-call price studies (median and quartiles by condition, an offer guide, negotiation candidates and scam flags), check seller ratings, message sellers for the first time, track unread chats and send offers.

```bash
claude mcp add wallapop -- npx -y @vtanco/wallapop-mcp
pbpaste | npx -y @vtanco/wallapop-mcp import-cookies   # optional: log in with your browser cookies
```

Search and analysis work without logging in. For chat and offers, export your es.wallapop.com cookies as JSON (Cookie-Editor) and import them as shown; they stay in `~/.wallapop-mcp/` on your machine. It is not affiliated with Wallapop, and the internal API it uses may change at any time.
