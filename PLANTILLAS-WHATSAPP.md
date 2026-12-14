# Plantillas de WhatsApp desde el formulario del cliente

Cómo pasar de «el cliente completó el formulario» a «plantillas pedidas a Meta». Sin datos del cliente ni claves: eso va en el entorno.

## Piezas

| Pieza | Qué hace |
|---|---|
| `public/formulario-plantillas-turquito.html` | Formulario público (`/formulario-plantillas-turquito.html` en el sitio del CRM). Pasos guiados, vista previa tipo WhatsApp, validaciones de Meta. Guarda el avance en el navegador y envía por Netlify Forms (formulario `plantillas-turquito`). |
| Campo `plantillas_json` de cada respuesta | Las plantillas elegidas: `nombre`, `categoria` (`UTILITY`/`MARKETING`), `idioma` (`es_AR`), `cuerpo`, `variables` con ejemplo, `botones`, `pie`, `nota`, `textoModificado`. |
| `scripts/plantillas-formulario-a-meta.mjs` | Convierte ese JSON a los cuerpos de la API de plantillas (variables con nombre, `parameter_format: "NAMED"`). Solo imprime. |
| `scripts/cargar-plantillas-kapso.mjs` | Las valida y las crea en Meta vía Kapso. **Simula por defecto**; solo con `--enviar` crea. Saltea las que ya existen. |
| `scripts/probar-plantillas-kapso.mjs` | Prueba contra un Kapso falso (`npm run test:plantillas`, corre en CI). |

## Pasos

1. **Ver la respuesta:** Netlify → sitio del CRM → Forms → `plantillas-turquito`. Netlify no avisa solo: activar el aviso por mail en Forms → Form notifications, o pedir que avisen.
2. **Revisar** el resumen: textos con `textoModificado`, notas del cliente y las respuestas a las preguntas (verificación de Meta, permiso para ofertas).
3. **Simular** (no envía nada). Con la sesión del CLI de Netlify abierta:
   ```sh
   node scripts/cargar-plantillas-kapso.mjs --netlify-site=<id del sitio> --prefijo=turquito_
   ```
   o, copiando el valor de `plantillas_json` a un archivo: `node scripts/cargar-plantillas-kapso.mjs respuesta.json --prefijo=turquito_`.
4. **Cargar en Meta**, con la clave del proyecto de Kapso donde está el número del cliente y el ID de su cuenta de WhatsApp Business:
   ```sh
   KAPSO_API_KEY=... KAPSO_WABA_ID=... node scripts/cargar-plantillas-kapso.mjs <origen> --prefijo=turquito_ --enviar
   ```
   Cada plantilla queda `PENDING`. Meta tarda hasta 24 h y puede rechazarla o pedir cambios; una plantilla enviada no se edita, se crea una nueva con otro nombre.
5. **Ver el estado** en Kapso → WhatsApp → Templates.

## Límites a tener presentes

- Si el negocio no está verificado en Meta, las aprobaciones pueden fallar (error 141010 al enviar). La pregunta del formulario sobre verificación lo anticipa.
- Una plantilla aprobada no hace que el sistema la use sola. Hoy los avisos de pedido salen solo dentro de las 24 h (`WHATSAPP.md`). Las difusiones usan plantillas aprobadas pero solo con variables de nombre del cliente o texto fijo (`DIFUSION.md`).
- Los botones de respuesta son parte del texto; el sistema todavía no actúa según el botón que toque el cliente.
- Marketing solo a clientes con la etiqueta «Acepta WhatsApp».
- El idioma `es_AR` sigue el patrón de códigos de Kapso, pero su documentación no lo confirma: si Meta lo rechaza, probar con `es`.
