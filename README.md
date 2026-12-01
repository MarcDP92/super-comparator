# Comparador Súper (Lidl · Aldi · Esclat)

Web app (PWA) para Android que compara precios entre Lidl, Aldi y Esclat.

## Qué hace
- **Productos**: productos genéricos con el precio de cada súper; compara por **€/kg, €/L o €/ud** aunque los envases sean distintos.
- **Historial**: cada precio queda guardado con su fecha, con gráfico de evolución.
- **Lista de la compra**: te dice qué comprar en cada súper, el total y cuánto ahorras frente a comprar todo en una tienda. Puedes desactivar las tiendas a las que no vas a ir.
- **Escáner de códigos de barras**: encuentra el producto o crea uno nuevo (nombre y tamaño desde Open Food Facts).
- Funciona sin conexión. Los datos se guardan solo en el móvil → usa *Ajustes › Exportar copia* para las copias de seguridad.

## Estructura
`docs/` contiene todo (HTML/CSS/JS, sin compilación). Para probar en el PC:

```
cd docs
python -m http.server 8765
```
y abre http://localhost:8765

## Instalar en Android
La cámara y la instalación necesitan **HTTPS**, así que la carpeta `docs/` se publica con GitHub Pages: https://marcdp92.github.io/super-comparator/. Después, en Chrome para Android: menú ⋮ › **Añadir a pantalla de inicio / Instalar app**.

## Esclat automático
No incluido todavía: la web de Esclat (compraonline.bonpreuesclat.cat) tiene una protección anti-bots que bloquea la descarga automática de precios. De momento hay un botón «Ver en Esclat online» en cada producto para consultar el precio y apuntarlo.
