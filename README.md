# CRM Contabilidad · Grupo Bill W

Aplicación web de contabilidad para **Grupo Bill W**, con acceso por palabra secreta (`SECRET_WORD`). Pensada para alojarse en **EasyPanel** con un solo contenedor.

## Qué incluye

- **Panel lateral izquierdo** con navegación entre vistas.
- **Resumen general (ejecutivo):** saldo actual, total séptimas, total gastos y reserva.
- **Resúmenes por mes (ejecutivos):** ingresos, gastos y saldo de fin de mes; con detalle desplegable.
- **Movimientos:** fecha, séptima (ingreso), gastos y comentarios del concepto. El **saldo corrido se calcula solo**. En **SEPTIMA → Registrar egreso** puedes capturar un gasto con fecha, concepto y monto. El egreso se refleja en el saldo de SEPTIMA y en el reporte del mes.
- **Reserva:** fondo que se desprende del saldo final de cada mes.
- **Séptimas extras:** colectas por motivo (por ejemplo, Cafetera), meta opcional y estado abierto/cerrado. Cada aportación registra persona, fecha y monto; cada gasto registra concepto, fecha y monto. Incluye edición, eliminación de registros y filtros por año/mes.
- **Reportes:** PDF mensual con saldo total al cierre y desglose de gastos y Séptimas extras. También hay un PDF por rango de fechas y se pueden generar reportes de meses con actividad solo en los fondos de reserva o Séptimas extras.
- **Datos precargados** desde el Excel original (`data/seed.json`). No hay que volver a capturarlos.

> Los apartados **Aportación clima** y **Promejora** se retiraron de la aplicación.
> Sus registros siguen guardados en `db.json` (campos `clima` y `promejora`) como
> historial: no se muestran ni se pueden editar, pero tampoco se borran.

Saldo inicial `$383.50` · saldo actual `$1,549.00` · gastos `$13,292.00` (idéntico a la hoja original).

## Persistencia

Los datos se guardan en `DATA_DIR/db.json` (por defecto `/data/db.json`).
La primera vez que arranca, si no existe la base, se crea a partir de `data/seed.json`.
**Monte un volumen en `/data`** para que los cambios sobrevivan a los reinicios.

## Desplegar en EasyPanel

1. Suba este proyecto a un repositorio Git (o use la opción de subir código).
2. En EasyPanel: **Create → App**.
3. Origen: el repositorio. EasyPanel detecta el `Dockerfile` automáticamente.
4. **Puerto interno:** `3000`.
5. En **Mounts / Volumes** agregue un volumen persistente montado en `/data`.
6. Deploy. Asigne el dominio y listo.

> El contenedor expone el puerto `3000`. EasyPanel se encarga del HTTPS y el dominio.

## Ejecutar en local

```bash
npm install
npm start
# abrir http://localhost:3000
```

Variables de entorno:

- `PORT` — puerto (por defecto `3000`).
- `DATA_DIR` — carpeta de datos (por defecto `/data` en Docker, `./data` en local).

## Reiniciar los datos

Borre `db.json` del volumen y reinicie: se regenerará desde `data/seed.json`.

## Séptimas extras y actualización

Los registros se guardan en `colectasExtras` dentro de la misma base y los mismos respaldos. La actualización convierte los registros del formato anterior en colectas agrupadas por motivo, conservando fechas, nombres (antes conceptos de ingreso) y montos. La conversión es idempotente y conserva también el formato anterior como historial; no vuelve a importarlo después de guardar el nuevo formato. No hay que borrar ni regenerar `db.json` al desplegar.

Cada colecta tiene motivo, meta opcional, estado y movimientos individuales. Una persona puede aportar varias veces en distintas fechas. Se muestran total recaudado, faltante para la meta, gastos y saldo disponible. Cerrar la colecta impide nuevos registros hasta reabrirla; permite corregir registros existentes. Solo se puede eliminar una colecta vacía.

Para descontar un gasto del total de Séptimas extras, abre **Egresos del fondo general** y usa **Registrar egreso**. Captura fecha, concepto y monto. Los registros se guardan en `egresosExtras` y se pueden editar o eliminar desde el mismo apartado. Los saldos de las colectas se calculan con sus propios movimientos.

El panel y el PDF mensual muestran el total general como la suma de los tres saldos independientes: SEPTIMA, RESERVA y SEPTIMAS EXTRAS. En el PDF se toman los saldos al cierre del mes seleccionado. Debajo se listan los gastos y los movimientos de Séptimas extras del mes, incluidos los egresos del fondo general. El PDF por fechas también incluye esos egresos.

Para ejecutar las pruebas de cálculo, compatibilidad de bases y contenido de reportes: `npm test` (Node 18 o superior).

