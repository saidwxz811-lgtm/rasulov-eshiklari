import { useEffect } from 'react'

export function useSEO({ title, description }) {
  useEffect(() => {
    if (title) document.title = title
    if (description) {
      let tag = document.querySelector('meta[name="description"]')
      if (!tag) {
        tag = document.createElement('meta')
        tag.setAttribute('name', 'description')
        document.head.appendChild(tag)
      }
      tag.setAttribute('content', description)
    }
    // Scrolling to the top on page change is done by App while the door
    // covers the screen; doing it here forced a synchronous layout mid-animation.
  }, [title, description])
}
