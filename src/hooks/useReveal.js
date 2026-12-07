import { useEffect, useRef } from 'react'
import { PAGE_MOTION } from '../motion/tokens'

// Adds the `in-view` class to any [data-reveal] descendant once it enters
// the viewport, powering the site's restrained fade-up motion.
export function useReveal(dep = []) {
  const scopeRef = useRef(null)

  useEffect(() => {
    const scope = scopeRef.current
    if (!scope) return
    const items = scope.querySelectorAll('[data-reveal]')
    items.forEach((el) => {
      el.classList.add('reveal')
      el.classList.add(`reveal-${el.dataset.reveal || 'up'}`)
    })
    if (!items.length) return

    const observer = new IntersectionObserver(
      (entries) => {
        // Items that arrive together enter one after another (after the
        // page heading and text), capped so long grids never lag.
        let order = 0
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const delay = (2 + Math.min(order, 8)) * PAGE_MOTION.stagger
            order += 1
            entry.target.style.setProperty('--reveal-delay', `${delay}ms`)
            entry.target.classList.add('in-view')
            observer.unobserve(entry.target)
          }
        })
      },
      { threshold: 0.15 }
    )

    items.forEach((el) => observer.observe(el))
    return () => observer.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, dep)

  return scopeRef
}
