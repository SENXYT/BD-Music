import type { SVGProps } from 'react'

type P = SVGProps<SVGSVGElement> & { size?: number }

function Svg({ size = 22, children, ...rest }: P) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="square"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  )
}

export const IconMenu = (p: P) => (
  <Svg {...p}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </Svg>
)
export const IconToStart = (p: P) => (
  <Svg {...p}>
    <path d="M6 5v14M19 5v14L9 12z" />
  </Svg>
)
export const IconPlay = (p: P) => (
  <Svg {...p} stroke="none">
    <path d="M7 4v16l13-8z" fill="currentColor" />
  </Svg>
)
export const IconPause = (p: P) => (
  <Svg {...p} stroke="none">
    <path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor" />
  </Svg>
)
export const IconLoop = (p: P) => (
  <Svg {...p}>
    <path d="M4 11V9a3 3 0 0 1 3-3h12M16 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3" />
  </Svg>
)
export const IconUpload = (p: P) => (
  <Svg {...p}>
    <path d="M12 15V3M7 8l5-5 5 5M4 16v5h16v-5" />
  </Svg>
)
export const IconClose = (p: P) => (
  <Svg {...p}>
    <path d="M5 5l14 14M19 5L5 19" />
  </Svg>
)
export const IconPlus = (p: P) => (
  <Svg {...p}>
    <path d="M12 4v16M4 12h16" />
  </Svg>
)
export const IconTrash = (p: P) => (
  <Svg {...p}>
    <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
  </Svg>
)
export const IconEdit = (p: P) => (
  <Svg {...p}>
    <path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" />
  </Svg>
)
export const IconTrimStart = (p: P) => (
  <Svg {...p}>
    <path d="M8 4v16M8 4h4M8 20h4M14 12h6" />
  </Svg>
)
export const IconTrimEnd = (p: P) => (
  <Svg {...p}>
    <path d="M16 4v16M16 4h-4M16 20h-4M4 12h6" />
  </Svg>
)
export const IconFolder = (p: P) => (
  <Svg {...p}>
    <path d="M3 6h6l2 2h10v11H3z" />
  </Svg>
)
export const IconGear = (p: P) => (
  <Svg {...p}>
    <path d="M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" />
    <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" />
  </Svg>
)

/** Metronom (Klick) */
export const IconMetronome = (p: P) => (
  <Svg {...p}>
    <path d="M9 3h6l4 18H5L9 3z" />
    <path d="M12 16l5-9" />
    <path d="M7.5 16h9" />
  </Svg>
)

/** Mitlaufen: Zeilen mit Markierung in der Mitte */
export const IconFollow = (p: P) => (
  <Svg {...p}>
    <path d="M4 5h16M4 19h16" />
    <path d="M3 12h3l2-2 2 2h11" />
  </Svg>
)
export const IconRec = (p: P) => (
  <Svg {...p} stroke="none">
    <circle cx="12" cy="12" r="7" fill="currentColor" />
  </Svg>
)
export const IconStop = (p: P) => (
  <Svg {...p} stroke="none">
    <path d="M6 6h12v12H6z" fill="currentColor" />
  </Svg>
)
export const IconMic = (p: P) => (
  <Svg {...p}>
    <path d="M9 4h6v10H9zM6 11v2a6 6 0 0 0 12 0v-2M12 19v2" />
  </Svg>
)
/** Reime: zwei Zeilen, deren Enden verbunden sind */
export const IconRhyme = (p: P) => (
  <Svg {...p}>
    <path d="M3 7h11M3 16h11M17 7h2v9h-2" />
  </Svg>
)
export const IconUndo = (p: P) => (
  <Svg {...p}>
    <path d="M9 5L4 10l5 5" />
    <path d="M4 10h10a6 6 0 010 12h-3" transform="translate(0 -3)" />
  </Svg>
)
export const IconRedo = (p: P) => (
  <Svg {...p}>
    <path d="M15 5l5 5-5 5" />
    <path d="M20 10H10a6 6 0 000 12h3" transform="translate(0 -3)" />
  </Svg>
)
