<div align="center">

<img src="assets/banner.svg" alt="wallapop-mcp: Wallapop dentro de Claude" width="100%">

<br>

[![npm](https://img.shields.io/npm/v/@vtanco/wallapop-mcp?color=13c1ac&label=npm)](https://www.npmjs.com/package/@vtanco/wallapop-mcp)
[![license](https://img.shields.io/badge/license-MIT-13c1ac)](LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A520-13c1ac)](https://nodejs.org)
[![MCP](https://img.shields.io/badge/Model_Context_Protocol-server-13c1ac)](https://modelcontextprotocol.io)

**Para comprar:** busca en toda España, haz estudios de precio en un minuto, comprueba a los vendedores y negocia por chat.<br>**Para vender:** publica y mejora tus anuncios, y deja que Claude prepare las respuestas a tus compradores.<br>Todo sin salir de tu conversación con Claude.

[Qué puedes hacer](#qué-puedes-hacer) · [Asistente de ventas](#asistente-de-ventas) · [Instalación](#instalación) · [Iniciar sesión](#iniciar-sesión) · [Herramientas](#herramientas) · [Cómo funciona](#cómo-funciona) · [FAQ](#preguntas-frecuentes) · [English](#english)

</div>

---

> [!NOTE]
> Proyecto **no oficial**, sin relación con Wallapop. Usa la API interna de la web, que puede cambiar en cualquier momento. Úsalo con cabeza y respetando las condiciones de uso de Wallapop.

## Qué puedes hacer

<table>
<tr>
<td width="33%" valign="top">
<img src="assets/icons/search.svg" width="44" alt=""><br>
<b>Buscar en toda España</b><br>
<sub>Con filtros de precio, categoría, distancia y orden. Varias búsquedas a la vez, sin duplicados.</sub><br>
<sub><code>search_products</code> <code>scan_products</code></sub>
</td>
<td width="33%" valign="top">
<img src="assets/icons/chart.svg" width="44" alt=""><br>
<b>Estudio de mercado</b><br>
<sub>Cuánto vale de verdad: precios por estado, guía de oferta y los mejores anuncios para negociar.</sub><br>
<sub><code>market_study</code></sub>
</td>
<td width="33%" valign="top">
<img src="assets/icons/seller.svg" width="44" alt=""><br>
<b>Saber si el vendedor es fiable</b><br>
<sub>Valoración media, número de reseñas, ventas, compras y denuncias recibidas.</sub><br>
<sub><code>get_seller</code></sub>
</td>
</tr>
<tr>
<td width="33%" valign="top">
<img src="assets/icons/chat.svg" width="44" alt=""><br>
<b>Escribir al vendedor</b><br>
<sub>Abre el chat de un anuncio aunque nunca hayáis hablado, y responde en los que ya tienes.</sub><br>
<sub><code>start_conversation</code> <code>send_message</code></sub>
</td>
<td width="33%" valign="top">
<img src="assets/icons/bell.svg" width="44" alt=""><br>
<b>No perder ningún mensaje</b><br>
<sub>Solo los chats que esperan tu respuesta, como comprador o como vendedor, con sus últimos mensajes.</sub><br>
<sub><code>get_unread</code></sub>
</td>
<td width="33%" valign="top">
<img src="assets/icons/tag.svg" width="44" alt=""><br>
<b>Hacer ofertas</b><br>
<sub>Oferta desde la app, con la protección de Wallapop. Te calcula el total con envío y protección antes de enviarla.</sub><br>
<sub><code>make_offer</code></sub>
</td>
</tr>
<tr>
<td width="33%" valign="top">
<img src="assets/icons/chat.svg" width="44" alt=""><br>
<b>Asistente de ventas</b><br>
<sub>Prepara las respuestas a quien te escribe por tus anuncios, según tus reglas. Tú apruebas cada una.</sub><br>
<sub><code>get_sales_inbox</code> <code>save_reply_draft</code> <code>send_reply_draft</code></sub>
</td>
<td width="33%" valign="top">
<img src="assets/icons/tag.svg" width="44" alt=""><br>
<b>Crear y editar anuncios</b><br>
<sub>Publica un anuncio con tus fotos o mejora el título, la descripción y el precio de los que ya tienes. Siempre con vista previa.</sub><br>
<sub><code>create_listing</code> <code>update_listing</code></sub>
</td>
<td width="33%" valign="top"></td>
</tr>
</table>

### Pídeselo con tus palabras

| Tú dices | Lo que pasa |
|---|---|
| *"Haz un estudio de mercado de la Fujifilm X100VI en toda España"* | Busca todas las formas de escribir el modelo, descarta accesorios, anuncios de "busco" y precios cebo, y te da precios por estado, una guía de oferta y los mejores candidatos |
| *"¿Es fiable el vendedor de este anuncio?"* | Valoración, reseñas, ventas, antigüedad y denuncias recibidas |
| *"Escríbele preguntando cuántos disparos tiene"* | Te enseña el mensaje, y cuando le das el visto bueno abre el chat y lo envía |
| *"¿Me ha contestado alguien?"* | Solo los chats pendientes, con lo último que te han dicho |
| *"Ofrécele 1.450 €"* | Calcula el total con envío y protección y, si confirmas, envía la oferta |
| *"Mejora el anuncio de mi Insta360"* | Lee tu anuncio, propone título y descripción nuevos, te enseña el cambio y lo aplica cuando dices que sí |
| *"Sube esta bici a 300 € con estas fotos"* | Busca la categoría, prepara el anuncio, te lo enseña y lo publica cuando lo apruebas |

### Así se ve un estudio de mercado

<img src="assets/market-study.svg" alt="Resultado de market_study para la Fujifilm X100VI: 204 anuncios, 42 son la cámara, precios por estado, guía de oferta y tres candidatos" width="100%">

Un estudio real hecho con `market_study` en unos 90 segundos:

- **De 204 anuncios a 42.** Se queda solo con los que son de verdad ese modelo (`X100VI` sí, `X100V` no) y quita accesorios, anuncios de "busco", reservados y precios cebo.
- **Precio por estado.** Cada punto es un anuncio. La franja marca dónde está la mitad central de los precios y la raya, la mediana. En rojo, los que tienen alguna alerta: precio demasiado bajo, vendedor sin reseñas ni ventas, muchas denuncias o palabras típicas de estafa.
- **Guía de oferta.** Dónde abrir, qué es un buen cierre y de qué precio no pasar.
- **Candidatos.** Los anuncios con más margen para negociar, con el porqué (días publicado, favoritos, valoración del vendedor, distancia) y una oferta sugerida.

## Asistente de ventas

Si vendes en Wallapop, Claude puede llevarte los chats: lee lo que te escriben, prepara cada respuesta siguiendo tus reglas y **solo envía lo que tú apruebas**.

```text
Tú:     Contesta a la gente que me ha escrito
Claude: Tienes 3 chats pendientes.
        Cámara GoPro · Laura ofrece 180 € (tu mínimo es 200 €)
          → "Hola Laura, gracias. Por 210 € es tuya, con envío por Wallapop."
        Bicicleta · Marcos: "Pásame tu WhatsApp"   ⚠ quiere salir de la app
          → "Prefiero hablarlo por aquí, ¿qué te gustaría saber?"
        ¿Envío las dos?
Tú:     Sí
```

1. **Tus reglas, una vez.** Precio mínimo, si haces envíos, dónde entregas en mano, qué incluye el producto y el tono. Se guardan en `~/.wallapop-mcp/sales-rules.json`, para todos tus anuncios o para cada uno. Si un anuncio no tiene precio mínimo, Claude te lo pregunta antes de negociar.
2. **Borradores, no envíos.** Las respuestas quedan en una cola local. Tú las revisas, las cambias si quieres y das el visto bueno.
3. **Salvaguardas.**
   - No se envía nada por debajo de tu precio mínimo, salvo que lo autorices.
   - Si el comprador escribe algo nuevo mientras revisas, el borrador se bloquea y hay que rehacerlo.
   - Avisa cuando alguien pide WhatsApp o teléfono, pagar por Bizum o transferencia, usar otro transportista o manda enlaces.

En clientes que admiten prompts MCP, usa el prompt **`sales_assistant`** para arrancarlo. En los demás, basta con pedírselo: *"Contesta a la gente que me ha escrito por mis anuncios"*.

> [!TIP]
> Puedes programar una tarea que lo ejecute cada hora: preparará los borradores y los tendrás esperando cuando abras Claude (`list_reply_drafts`). Sin ti delante, solo prepara; nunca envía.

## Instalación

Necesitas **Node.js 20 o superior** y un cliente MCP: Claude Code, Claude Desktop, Cursor u otro.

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

Cambia las coordenadas por las de tu ciudad. Sin iniciar sesión ya puedes buscar, estudiar precios y consultar anuncios y vendedores.

## Iniciar sesión

Hace falta para todo lo que toca tu cuenta: chatear y ofertar, crear y editar tus anuncios, el asistente de ventas, y gestionar favoritos y alertas. El MCP usa la sesión de tu navegador: **tu contraseña nunca pasa por él**.

1. Entra en [es.wallapop.com](https://es.wallapop.com) con tu cuenta (vale también con Google o Apple).
2. Instala la extensión [Cookie-Editor](https://cookie-editor.com) y, con Wallapop abierto, pulsa **Export → JSON**.
3. Guarda las cookies con un comando:

   ```bash
   pbpaste | npx -y @vtanco/wallapop-mcp import-cookies
   ```

   En Linux usa `xclip -o` y en Windows `Get-Clipboard` en lugar de `pbpaste`, o pásale un fichero: `npx -y @vtanco/wallapop-mcp import-cookies cookies.json`.

4. Reinicia tu cliente MCP.

Las cookies se guardan en `~/.wallapop-mcp/cookies.json`, con permisos solo para tu usuario. La sesión se renueva sola cada hora y dura semanas; cuando caduque, repite los pasos 2 y 3.

> [!WARNING]
> Esas cookies dan acceso a tu cuenta. No las pegues en chats, issues ni repositorios. Si se te escapan, cierra la sesión en Wallapop y vuelve a entrar.

## Herramientas

#### Buscar y analizar · sin login

| Herramienta | Para qué | Parámetros principales |
|---|---|---|
| `market_study` | Estudio de precios completo en una llamada | `query`, `variants`, `exclude`, `minPrice`, `maxPrice`, `distanceKm` |
| `search_products` | Una búsqueda con filtros | `keywords`, `minPrice`, `maxPrice`, `categoryId`, `distanceKm`, `orderBy` |
| `scan_products` | Varias búsquedas a la vez, sin duplicados, solo anuncios con envío y con aviso de posibles estafas | `queries[]`, `distanceKm` |
| `get_listing` | Ficha completa de un anuncio | `itemId` (id, slug o URL) |
| `get_seller` | Vendedor: ★ media, reseñas, puntuación 0–100, ventas, compras y denuncias | `reference` (id o slug) |
| `list_categories` | Categorías y sus ids | — |

#### Chat y compras · con login

| Herramienta | Para qué | Parámetros principales |
|---|---|---|
| `start_conversation` | Escribir a un vendedor por primera vez | `itemId`, `text` |
| `get_unread` | Chats que esperan tu respuesta, con sus últimos mensajes | `sinceHours`, `recent` |
| `list_conversations` · `get_messages` | Bandeja de entrada y conversación completa | `conversationId` |
| `send_message` | Responder en un chat que ya existe | `conversationId`, `text` |
| `make_offer` | Enviar una oferta de compra (si la aceptan, se paga) | `itemId`, `amount` |
| `favorite_listing` · `unfavorite_listing` | Favoritos | `itemId` |
| `get_saved_searches` · `create_saved_search` · `delete_saved_search` | Alertas de búsqueda | `keywords`, `searchId` |
| `server_status` · `refresh_session` | Estado de la sesión | — |

#### Tus anuncios · con login

| Herramienta | Para qué | Parámetros principales |
|---|---|---|
| `list_my_listings` | Tus anuncios con precio, visitas, favoritos y chats | `status` (`published` o `sold`) |
| `get_my_listing` | Un anuncio tal como lo ve el formulario de edición | `itemId` |
| `update_listing` | Cambiar título, descripción, precio, estado, marca, categoría o envío. Las fotos se mantienen | `itemId`, campos a cambiar, `confirm` |
| `suggest_category` | La categoría que Wallapop propone para un título | `title` |
| `create_listing` | Publicar un anuncio nuevo con fotos de tu ordenador | `title`, `description`, `price`, `condition`, `categoryLeafId`, `images[]`, `confirm` |

`update_listing` y `create_listing` no cambian nada hasta que se llaman con `confirm: true`: antes devuelven una vista previa para que la apruebes.

#### Asistente de ventas · con login

| Herramienta | Para qué | Parámetros principales |
|---|---|---|
| `get_sales_inbox` | Chats en los que vendes: qué dice el comprador, tus reglas para ese anuncio, alertas y borrador pendiente | `onlyPending`, `itemId` |
| `get_sales_rules` · `set_sales_rules` | Tus reglas: precio mínimo, envío, entrega en mano, datos del producto, tono | `scope` (`defaults` o id del anuncio), `minPrice`, `facts`... |
| `save_reply_draft` | Guarda una respuesta sin enviarla y avisa de problemas | `conversationId`, `text`, `note` |
| `list_reply_drafts` · `discard_reply_draft` | Borradores pendientes, enviados o descartados | `status`, `draftId` |
| `send_reply_draft` | Envía un borrador aprobado | `draftId`, `text` (editado), `allowBelowFloor` |

> [!TIP]
> Las herramientas que escriben o envían algo están marcadas para que tu cliente MCP te pida confirmación. Aun así, pide a tu asistente que **te enseñe cada mensaje y oferta antes de enviarlos**.

## Cómo funciona

```mermaid
flowchart LR
    T(["Tú"]) -->|"pides en lenguaje natural"| C["Claude u otro<br>cliente MCP"]
    C <-->|"herramientas MCP<br>(stdio)"| M["wallapop-mcp<br>en tu ordenador"]
    M -->|"búsqueda y fichas<br>sin login"| A[("API de Wallapop")]
    M -->|"chat y ofertas<br>con tu sesión"| A
    K[/"~/.wallapop-mcp<br>cookies y sesión"/] -.-> M
```

- **Todo corre en tu ordenador.** El MCP habla directamente con Wallapop; no hay ningún servidor intermedio ni se envían datos a terceros.
- **Búsqueda y fichas:** la API que usa la web, con la página del anuncio como respaldo y, en último caso, un Chrome oculto.
- **Sesión:** la cookie de la web se canjea por un token de acceso que dura una hora y se renueva solo.
- **Chat:** igual que la web: abre la conversación del anuncio y publica los mensajes por su canal de tiempo real.
- **Estudio de mercado:** busca cada forma de escribir el nombre con cuatro órdenes distintos, porque Wallapop limita los resultados de cada lista. Después lee la ficha y el vendedor de los 60 anuncios más baratos y calcula los cuartiles por estado.

## Preguntas frecuentes

<details>
<summary><b>¿Puede enviar mensajes u ofertas por su cuenta?</b></summary>
<br>
Las herramientas solo hacen lo que el asistente les pide, y las que envían algo están marcadas para que el cliente MCP pida confirmación. La buena práctica es decirle a Claude que te enseñe cada mensaje antes de enviarlo. Ninguna herramienta envía nada en segundo plano.
</details>

<details>
<summary><b>¿Por qué cookies y no email y contraseña?</b></summary>
<br>
El inicio de sesión con email y contraseña por la API dejó de funcionar. Usar la sesión del navegador además evita que tu contraseña pase por el MCP, y funciona igual si entras con Google o Apple.
</details>

<details>
<summary><b>¿Me pueden bloquear la cuenta?</b></summary>
<br>
Es una herramienta no oficial, así que no hay garantías. El MCP espera un mínimo entre peticiones (<code>WALLAPOP_RATE_DELAY_MS</code>) y se comporta como la web. Úsalo como lo usarías tú a mano: nada de mensajes masivos ni de spam.
</details>

<details>
<summary><b>¿Cuánto tarda un estudio de mercado?</b></summary>
<br>
Entre uno y dos minutos, porque hace decenas de búsquedas y lee anuncio por anuncio respetando la pausa entre peticiones. Puedes bajar <code>enrichLimit</code> para que vaya más rápido a cambio de menos detalle.
</details>

<details>
<summary><b>¿Funciona fuera de España?</b></summary>
<br>
Está pensado para es.wallapop.com. <code>market_study</code> se queda por defecto con los anuncios de España (<code>country: "ES"</code>); pasa <code>country: null</code> para incluir el resto.
</details>

## Hoja de ruta

- [x] Inicio de sesión con las cookies del navegador
- [x] Primer mensaje a un vendedor
- [x] Valoración y reseñas de vendedores
- [x] `market_study` y `get_unread`
- [x] Asistente de ventas con borradores que apruebas tú
- [x] Crear y editar anuncios
- [ ] Aceptar o rechazar ofertas recibidas desde el asistente
- [ ] Reservar, marcar como vendido y cambiar fotos de un anuncio
- [ ] Seguimiento de precios de un producto a lo largo del tiempo

¿Echas algo en falta? [Abre una issue](https://github.com/vTanco/wallapop-mcp/issues).

## Configuración

Todo es opcional. Usa variables de entorno en la configuración de tu cliente MCP o un fichero `~/.wallapop-mcp/.env` (tienes una plantilla en [`.env.example`](.env.example)).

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

Basado en [WallpopMCP](https://github.com/AdeiTamayo/WallpopMCP) de **Adei Tamayo**, que hizo el trabajo de ingeniería inversa inicial. Este fork añade el inicio de sesión con cookies, el primer mensaje a vendedores, la valoración de vendedores, `market_study`, `get_unread`, el asistente de ventas, crear y editar anuncios y la instalación con `npx`.

Licencia [MIT](LICENSE).

---

## English

**wallapop-mcp** is an unofficial [MCP](https://modelcontextprotocol.io) server for Wallapop, the Spanish second-hand marketplace. It lets Claude or any MCP client:

- **search** all of Spain with price, category, distance and sort filters;
- run a **one-call price study** (`market_study`): median and quartiles by condition, an offer guide, negotiation candidates and scam flags;
- **check sellers**: average rating, review count, sales and reports received;
- **message sellers** for the first time, track **unread chats** and send **offers**;
- **create and edit your listings** (with a preview before anything changes);
- act as a **sales assistant**: draft replies to buyers following your rules (minimum price, shipping, facts, tone) and send only the ones you approve.

```bash
claude mcp add wallapop -- npx -y @vtanco/wallapop-mcp
pbpaste | npx -y @vtanco/wallapop-mcp import-cookies   # optional: log in with your browser cookies
```

Search and analysis work without logging in. For chat, offers, your listings and the sales assistant, export your es.wallapop.com cookies as JSON (Cookie-Editor) and import them as shown; they stay in `~/.wallapop-mcp/` on your machine and everything runs locally. Tools that send something are annotated so MCP clients ask for confirmation. Not affiliated with Wallapop; the internal API it uses may change at any time.
