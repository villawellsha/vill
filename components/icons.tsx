import * as React from "react";

type Props = React.SVGProps<SVGSVGElement>;
const base = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

export const ArrowRight = (p: Props) => (<svg {...base} {...p}><path d="M5 12h14M13 6l6 6-6 6" /></svg>);
export const ChevronLeft = (p: Props) => (<svg {...base} {...p}><path d="M15 6l-6 6 6 6" /></svg>);
export const ChevronRight = (p: Props) => (<svg {...base} {...p}><path d="M9 6l6 6-6 6" /></svg>);
export const Check = (p: Props) => (<svg {...base} {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>);
export const Cross = (p: Props) => (<svg {...base} {...p}><path d="M6 6l12 12M18 6L6 18" /></svg>);
export const Users = (p: Props) => (<svg {...base} {...p}><circle cx="9" cy="8" r="3.2" /><path d="M2.8 19c.6-3.2 3-5 6.2-5s5.6 1.8 6.2 5M16 5.200a3.2 3.2 0 010 5.600M18.5 14.600c1.6.8 2.5 2.3 2.8 4.4" /></svg>);
export const Clock = (p: Props) => (<svg {...base} {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.500V12l3 2" /></svg>);
export const Pin = (p: Props) => (<svg {...base} {...p}><path d="M12 21s6.5-5.6 6.5-11A6.5 6.5 0 005.5 10c0 5.4 6.5 11 6.5 11z" /><circle cx="12" cy="10" r="2.3" /></svg>);
export const Phone = (p: Props) => (<svg {...base} {...p}><path d="M5 4h3.500l1.5 4-2 1.500a11 11 0 005.5 5.500l1.5-2 4 1.500V19a1.5 1.5 0 01-1.6 1.500C10.5 20 4 13.5 3.5 5.600A1.5 1.5 0 015 4z" /></svg>);
export const Mail = (p: Props) => (<svg {...base} {...p}><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="M4 7l8 6 8-6" /></svg>);
export const Calendar = (p: Props) => (<svg {...base} {...p}><rect x="4" y="5.5" width="16" height="14.5" rx="2" /><path d="M4 10h16M8.5 3.500v4M15.5 3.500v4" /></svg>);
export const Door = (p: Props) => (<svg {...base} {...p}><path d="M6.5 20.500V8.500a5.5 5.5 0 0111 0v12M4 20.500h16M14.5 13v1" /></svg>);
