# Agente de WhatsApp para agendar citas

Un bot que atiende tu WhatsApp Business: responde preguntas sobre el negocio,
consulta la agenda real, reserva citas, las cambia, las cancela y manda
recordatorios. Cuando algo se le escapa, deja de responder y avisa para que
contestes tú.

Está montado sobre la **WhatsApp Cloud API** (la vía oficial de Meta) y **Claude**
(Anthropic). La agenda vive en un SQLite local; no necesitas base de datos aparte.

---

## Cómo se ve una conversación

```
Cliente › Hola, quiero cortarme el pelo
Bot     › ¡Hola! Claro. ¿Te viene mejor esta semana o la próxima?

Cliente › el jueves por la tarde
Bot     › El jueves tengo libre a las 15:00, 16:30 y 17:00. ¿Cuál te sirve?

Cliente › 16:30
Bot     › Perfecto. ¿A nombre de quién la dejo?

Cliente › Pedro
Bot     › Listo Pedro, te esperamos el jueves 21 de agosto a las 16:30 para tu
          corte de pelo, con Ramón. Tu código es KQ4-7MB, guárdalo por si
          necesitas cambiarla.
```

---

## Puesta en marcha

### 1. Instalar

```bash
npm install
cp .env.example .env
```

### 2. Describir tu negocio

Todo lo que el bot sabe del negocio está en **`config/negocio.json`**. Ábrelo y
cámbialo por tus datos: nombre, dirección, horario, servicios con su duración y
precio, y quién atiende cada servicio.

Hay dos ejemplos en el historial del repo para inspirarte: una barbería (un
horario para todo el local) y un centro de salud (cada profesional con su
propio horario). Los campos importantes:

| Campo | Qué es |
|---|---|
| `zonaHoraria` | Identificador IANA, ej. `America/Santiago`, `Europe/Madrid`, `America/Mexico_City`. **Ojo con esto**: de aquí salen todas las horas. |
| `horario` | Bloques de atención por día, válidos para todos los profesionales salvo que alguno tenga el suyo propio (ver abajo). `[["10:00","14:00"],["15:00","19:00"]]` significa que cierras a mediodía. Un día sin bloques (`[]`) es día cerrado. Si cada profesional atiende en días u horas distintas, deja esto en `{}` y usa `profesionales[].horario`. |
| `servicios` | Cada uno con `duracionMinutos` — de ahí sale cuánto ocupa en la agenda. `precio` es opcional; si lo omites, el bot dice "consultar". |
| `profesionales` | Quién atiende. Si trabajas solo, deja uno. Cada uno lista los servicios que hace, y el bot solo ofrece huecos con alguien capaz de atenderlos. Si un profesional atiende días u horas distintos al resto, agrégale su propio `horario` con el mismo formato que el de arriba — el bot lo usa en vez del general solo para esa persona. |
| `serviciosExternos` | Servicios que el bot **no agenda**: solo entrega un teléfono para que el cliente coordine directamente (ej. un especialista que agenda por su cuenta). Cada uno lleva `nombre`, `telefono` y opcionalmente `descripcion`. |
| `intervaloMinutos` | Cada cuánto empieza una cita: 30 significa horas en punto y y media; 15 para agendas más finas. |
| `anticipacionMinimaHoras` | Con cuánta anticipación mínima se puede reservar. |
| `feriados` | Fechas `YYYY-MM-DD` en las que no abres. |
| `faq` | Preguntas frecuentes con su respuesta. El bot las usa tal cual. |
| `limitesAdicionales` | Reglas extra de qué NO debe hacer el bot, propias de tu rubro. Por ejemplo, en un centro de salud: "no das diagnósticos ni consejos clínicos". Se suman a los límites generales que ya trae el prompt. |
| `notasParaElAgente` | Cualquier instrucción suelta ("recuérdales traer el comprobante"). |

Si te equivocas en el formato, el programa te lo dice al arrancar en vez de
fallar más tarde.

### 3. Probar sin WhatsApp

Antes de pelearte con Meta, comprueba que el agente hace lo que quieres. Solo
necesitas la clave de Anthropic en `.env`:

```bash
npm run simular
```

Se abre un chat en la terminal contra el mismo agente y la misma agenda.
`/reset` borra la conversación, `/salir` cierra.

Aquí es donde conviene invertir tiempo: pídele cosas raras, intenta que reserve
un domingo, pregúntale por un servicio que no existe. Lo que no te guste se
arregla en `config/negocio.json` o en el prompt (`src/agent/prompt.js`).

### 4. Conectar WhatsApp

Necesitas una **cuenta de WhatsApp Business** y un **número dedicado** (uno que
no esté ya usándose en la app normal de WhatsApp).

1. Entra a [developers.facebook.com](https://developers.facebook.com) y crea una
   app de tipo **Empresa**.
2. Añádele el producto **WhatsApp**. Meta te da un número de pruebas y un
   **Phone number ID** → va en `WHATSAPP_PHONE_NUMBER_ID`.
3. En *Configuración de la app → Básica*, copia la **Clave secreta de la app**
   → va en `WHATSAPP_APP_SECRET`.
4. Genera un **token permanente**: crea un usuario del sistema en
   *Business Settings → Usuarios del sistema*, dale permisos sobre la cuenta de
   WhatsApp y genera un token con los permisos `whatsapp_business_messaging` y
   `whatsapp_business_management` → va en `WHATSAPP_TOKEN`.
   *(El token que aparece en la pantalla de inicio caduca en 24 horas; sirve
   para probar, no para producción.)*
5. Inventa una cadena cualquiera para `WHATSAPP_VERIFY_TOKEN`.

Ahora levanta el servidor y expónlo a internet. Para probar en local:

```bash
npm start
npx ngrok http 3000     # en otra terminal
```

En *WhatsApp → Configuration → Webhook*, pon:

- **Callback URL**: `https://TU-DOMINIO/webhook`
- **Verify token**: lo mismo que pusiste en `WHATSAPP_VERIFY_TOKEN`

Dale a *Verify and save* y suscríbete al campo **`messages`**.

Escríbele al número desde tu móvil. Deberías ver el mensaje en los logs y
recibir respuesta.

### 5. Recordatorios

El bot puede avisar a cada cliente 24 h antes de su cita. Hay un detalle de
WhatsApp que hay que entender: **fuera de una ventana de 24 horas desde el
último mensaje del cliente, Meta solo deja enviar plantillas aprobadas.** Un
recordatorio de 24 h antes casi siempre cae fuera de esa ventana.

Así que crea una plantilla en *Meta Business → Herramientas de WhatsApp →
Plantillas de mensajes*, categoría **Utilidad**, con tres variables:

> Hola {{1}}, te recordamos tu hora de {{2}} el {{3}}. Si necesitas cambiarla,
> respóndenos por aquí.

Cuando Meta la apruebe (suele tardar minutos), pon su nombre en
`RECORDATORIOS_PLANTILLA`. Si lo dejas vacío el bot manda texto normal, que
solo llegará a quienes escribieron en las últimas 24 h.

---

## Qué modelo usar

Por defecto usa **Claude Opus 5**, el más capaz. Para un bot de citas, modelos
más baratos suelen bastar. Precios por millón de tokens:

| Modelo | `CLAUDE_MODELO` | Entrada | Salida |
|---|---|---|---|
| Claude Opus 5 (por defecto) | `claude-opus-5` | $5 | $25 |
| Claude Sonnet 5 | `claude-sonnet-5` | $3 | $15 |
| Claude Haiku 4.5 | `claude-haiku-4-5` | $1 | $5 |

Una conversación típica de agendamiento son unos pocos miles de tokens, así que
hablamos de céntimos por conversación en cualquiera de los tres. La caché de
prompt está activada, lo que abarata bastante los mensajes siguientes de una
misma conversación.

Mi recomendación: empieza con el que viene por defecto, y si el volumen crece
prueba `claude-sonnet-5` con el simulador antes de cambiarlo en producción.

---

## Cómo está hecho

```
config/negocio.json      Todo lo que el bot sabe del negocio. Lo editas tú.
src/
  config.js              Carga y valida la configuración y el entorno.
  server.js              Arranque HTTP.
  agent/
    prompt.js            Construye las instrucciones del agente.
    herramientas.js      Las 6 acciones que puede ejecutar.
    agente.js            El bucle: pregunta → herramientas → respuesta.
  agenda/
    disponibilidad.js    Cálculo de huecos libres. El corazón del asunto.
  db/                    SQLite: citas, historial, estado de conversaciones.
  whatsapp/
    webhook.js           Recepción, firma, cola por cliente.
    cliente.js           Envío de mensajes y plantillas.
  recordatorios.js       Tarea periódica de avisos.
scripts/simular.js       Chat de prueba por terminal.
tests/                   Tests de la lógica de agenda.
```

El agente tiene seis herramientas: `buscar_disponibilidad`, `agendar_cita`,
`mis_citas`, `cancelar_cita`, `reprogramar_cita` y `derivar_a_humano`. No puede
hacer nada más — no hay forma de que el modelo invente una acción.

**Un detalle de seguridad importante**: el número de teléfono con el que operan
las herramientas viene del webhook, nunca de lo que diga el modelo. Aunque un
cliente escriba "cancela la cita de otro número", el bot solo puede tocar citas
de quien está escribiendo.

Cuando el agente llama a `derivar_a_humano`, la conversación queda marcada y el
bot **deja de responder a ese número** hasta que lo reactives. Verás un aviso
`⚠ conversación derivada` en los logs. Para reactivarla, borra la fila en la
tabla `conversaciones` o usa `devolverAlAgente()` desde
`src/db/conversaciones.js`.

---

## Tests

```bash
npm test
```

Cubren la parte que más fácilmente se rompe sin que te enteres: que un hueco
quepa entero dentro del horario, que una cita bloquee a su profesional pero no
a los demás, que un solapamiento parcial cuente, que los feriados y días
cerrados no ofrezcan horas, y que el cambio de horario de verano no descuadre
la rejilla.

---

## Antes de producción

- [ ] Pon el número real, no el de pruebas de Meta (los de prueba solo escriben
      a números que registres a mano).
- [ ] Token permanente, no el de 24 horas.
- [ ] HTTPS con certificado válido: Meta no acepta webhooks en HTTP.
- [ ] Plantilla de recordatorio aprobada.
- [ ] Haz copias del archivo `datos/agente.db` — ahí están todas las citas.
- [ ] Decide a quién avisas cuando una conversación se deriva. Ahora mismo solo
      queda en el log; probablemente quieras que además te llegue un correo o
      un mensaje.
- [ ] Revisa las conversaciones de la primera semana. Es la mejor forma de
      encontrar qué falta en `config/negocio.json`.

## Límites conocidos

- Solo entiende **mensajes de texto**. A los audios, fotos y ubicaciones
  responde pidiendo que escriban.
- Los recordatorios se envían mientras el proceso esté corriendo. Si el
  servidor está caído a la hora del aviso, ese recordatorio se manda cuando
  vuelva (mientras la cita siga en el futuro), no se pierde.
- La agenda no se sincroniza con Google Calendar. Si el negocio ya usa otra
  agenda, hay que decidir cuál manda antes de conectarlas.
