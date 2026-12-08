import { otherDoors, products } from './products.js'

const allProducts = [...products, ...otherDoors]
const byId = new Map(allProducts.map((product) => [product.id, product]))

// The main door of each list page.
const PAGE_DOORS = {
  '/mahsulotlar': 'knyaz-1',
  '/boshqa-eshiklar': 'tubo-101',
  '/aloqa': 'versal',
}
const FALLBACK_DOOR = 'knyaz-1'

/** Index of the colour variant a product opens on: the one on its card. */
export function defaultVariantIndex(product) {
  if (!product?.colorVariants?.length) return 0
  const index = product.colorVariants.findIndex((variant) => variant.image === product.image)
  return index < 0 ? 0 : index
}

/**
 * Which door the page transition shows on the way to `pathname`.
 *
 * - A product page (/mahsulot/:id) shows that very product, in the colour
 *   its page opens on (the one on its card), hinged opposite its handle.
 * - A list page shows its own main door (PAGE_DOORS); any other page, and a
 *   product without a door (furniture), shows the shop's signature door.
 *
 * Returns { id, image, handleSide, leaves, handleStyle, handleUV, panels,
 * carving, casingStyle }: `image` is the product photo, which the 3D stage
 * maps to its processed leaf textures; the handle fields place the 3D handle
 * over the drawn one, `panels` and `carving` the mouldings and the carving
 * over the drawn ones; `casingStyle` picks the casing. A colour variant
 * shares the product's panels and carving unless it has its own.
 */
export function doorForPath(pathname) {
  const productId = pathname.startsWith('/mahsulot/') ? decodeURIComponent(pathname.slice('/mahsulot/'.length)) : null
  const wanted = productId ? byId.get(productId) : byId.get(PAGE_DOORS[pathname] ?? FALLBACK_DOOR)
  const product = wanted?.handleSide ? wanted : byId.get(FALLBACK_DOOR)
  const variant = product.colorVariants?.[defaultVariantIndex(product)]
  return {
    id: product.id,
    image: variant?.image ?? product.image,
    handleSide: product.handleSide,
    leaves: product.leaves ?? 1,
    handleStyle: variant?.handleStyle ?? product.handleStyle,
    handleUV: variant?.handleUV ?? product.handleUV,
    panels: variant?.panels ?? product.panels,
    carving: variant?.carving ?? product.carving,
    casingStyle: product.casingStyle,
    fallback: product.image, // if this colour has no processed photo
  }
}

/** Every door photo the transition can show (for the debug page and checks). */
export function allDoorScenes() {
  return allProducts
    .filter((product) => product.handleSide)
    .flatMap((product) =>
      (product.colorVariants ?? [{ image: product.image, name: '' }]).map((variant) => ({
        id: product.id,
        name: product.name,
        color: variant.name,
        image: variant.image,
        handleSide: product.handleSide,
        leaves: product.leaves ?? 1,
        handleStyle: variant.handleStyle ?? product.handleStyle,
        handleUV: variant.handleUV ?? (variant.image === product.image ? product.handleUV : undefined),
        panels: variant.panels ?? product.panels,
        carving: variant.carving ?? product.carving,
        casingStyle: product.casingStyle,
        fallback: product.image,
      })),
    )
}
