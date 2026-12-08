# Plan: puntaje de vendedores y control de metas

Pedido en la reunión con El Turquito: ponerle metas a cada vendedor, ver si las cumplió y clasificarlos.

## Qué ya existe (commit local, sin publicar)

Módulo «Objetivos»: metas por vendedor (ventas en cantidad o monto, clientes contactados, tareas completadas),
diarias, semanales o mensuales, con porcentaje de avance y «Cumplido» / «Pendiente».
Migración `supabase/migrations/20261206110000_objetivos.sql`.

## Qué falta

1. Un puntaje que resuma todas las metas de un vendedor.
2. Una tabla de posiciones.
3. Un historial: quién cumplió y quién no, semana por semana y mes por mes.
4. Que cambiar una meta no reescriba los resultados pasados.
5. Cargar la misma meta a varios vendedores de una vez.

## Reglas del puntaje

- Va de 0 a 100.
- Cada meta aporta su avance, con tope en 100 % (pasarse en una no tapa lo que faltó en otra).
- Cada meta tiene un **peso** de 1 a 5 (por defecto 1). El puntaje es el promedio ponderado.
- Se redondea hacia abajo: 100 solo si se cumplieron todas.
- Estados: **Cumplió** (100), **Casi** (80 a 99), **No cumplió** (menos de 80).
- Una meta diaria cuenta solo en los días marcados (por defecto lunes a sábado).
- Puntaje de un día: las metas diarias. De una semana: diarias y semanales. De un mes: las tres.
- Una meta diaria en una semana o un mes: promedio de sus días. Una semanal en un mes: las semanas que terminan en ese mes.
- Lo que está en curso se muestra como **provisional**.
- En la vista Día entran todas las metas con su avance parcial. Dentro de una semana o un mes, el día de hoy cuenta
  solo si ya se cumplió; lo mismo la semana en curso dentro del mes.
- No se prorratea: una meta que empieza a mitad del período se mide desde ese día contra la meta completa. El alta
  propone empezar al inicio del período; los cambios y las bajas rigen al cierre del período.
- Dos versiones de una meta en el mismo rango cuentan como una sola (peso y valor mostrados: los de la última).
- Un vendedor desactivado no aparece en el puntaje ni en el historial.
- Los días y semanas que todavía no empezaron no cuentan.

Ejemplo:

| Meta | Logrado | Avance | Peso |
|---|---|---|---|
| 10 ventas | 8 | 80 | 3 |
| 20 clientes contactados | 22 | 100 (tope) | 2 |
| 5 tareas | 5 | 100 | 1 |

Puntaje = (80×3 + 100×2 + 100×1) / 6 = **90 → Casi**.

## Quién ve qué

- Administrador: tabla de posiciones, historial de todos, carga de metas y exportación.
- Vendedor: solo su puntaje, su historial y sus metas. No ve a los demás.

## Pantallas (dentro de «Objetivos»)

- **Resultados:** Día / Semana / Mes con flechas para ir atrás. Vendedor, puntaje con barra, estado,
  «cumplió 2 de 3», detalle por meta y botón de exportar (CSV).
- **Historial:** vendedores en filas; últimas 8 semanas o 6 meses en columnas, con número y estado
  (no solo color).
- **Metas:** alta para uno o varios vendedores, peso, días que cuenta y vigencia. Al cambiar una meta:
  «desde el próximo período» (por defecto) o «corregir también lo anterior».
- **Panel del vendedor:** «Tu puntaje» de hoy, la semana y el mes.

## Base de datos (migración nueva; no editar 20261206110000)

- `objetivos.peso` (1 a 5, por defecto 1) y `objetivos.dias` (días ISO 1 a 7, por defecto 1 a 6).
- Versiones de una meta sin superposición de vigencias: cambiar la meta cierra la anterior (`vigente_hasta`)
  y crea otra. «Dar de baja» cierra la vigencia; `activo = false` queda para anular una carga errónea.
- `objetivos_avance` respeta `dias`.
- RPC de puntaje por rango y de historial, con los mismos controles que `objetivos_avance`: security definer,
  `search_path = ''`, `tiene_modulo('objetivos')`, filtro por cuenta y, si no es administrador, solo lo propio.
- Medir en PGlite con 20 vendedores, 4 metas cada uno y 6 meses de datos.

## Reparto

| Quién | Qué |
|---|---|
| Juan | Base, RPC y pruebas SQL; lógica pura del puntaje con sus casos |
| Pedro | Pantallas, formulario, panel del vendedor y capturas (escritorio y 375 px) |
| Jefe | Contrato entre ambos, revisión cruzada, verificación final |

Tiempo estimado: 2 a 3 horas. Nada se publica sin OK.

## Después

1. **Zonas:** asignar zona y vendedor a varios clientes de una vez; filtrar Ventas por zona.
2. **Etiquetas en productos:** al comprar, el cliente queda etiquetado.
3. WhatsApp y Meta (al final).

## Para confirmar con El Turquito

- ¿Los vendedores trabajan de lunes a sábado?
- ¿El vendedor debe ver la tabla de posiciones o solo lo suyo?
- ¿Qué metas pesan más?
- ¿Hay premio o comisión atada al puntaje? Si la hay, conviene congelar los resultados de cada mes cerrado.
