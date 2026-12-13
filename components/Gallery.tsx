"use client";

import Image from "next/image";
import { useCallback, useRef, useState } from "react";
import type { GalleryPhoto } from "@/content/types";
import { ArrowIcon, CloseIcon } from "./Icons";

export function Gallery({ photos }: { photos: GalleryPhoto[] }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const touchX = useRef<number | null>(null);
  const [index, setIndex] = useState<number | null>(null);
  const count = photos.length;

  const step = useCallback(
    (by: number) => setIndex((i) => (i === null ? i : (i + by + count) % count)),
    [count],
  );

  const open = (i: number) => {
    setIndex(i);
    dialogRef.current?.showModal();
  };
  const close = () => dialogRef.current?.close();

  const current = index === null ? null : photos[index];

  return (
    <>
      <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
        {photos.map((photo, i) => (
          <li key={photo.src}>
            <a
              href={photo.src}
              onClick={(event) => {
                event.preventDefault();
                open(i);
              }}
              className="group relative block overflow-hidden rounded-card bg-sunken"
            >
              <Image
                src={photo.src}
                alt={photo.alt}
                width={1600}
                height={1200}
                sizes="(min-width: 1024px) 360px, 50vw"
                className="aspect-[4/3] w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
              />
              <span className="sr-only">View full screen</span>
            </a>
          </li>
        ))}
      </ul>

      <dialog
        ref={dialogRef}
        aria-label="Photo viewer"
        onClose={() => setIndex(null)}
        onClick={(event) => {
          if (event.target === event.currentTarget) close();
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") step(1);
          if (event.key === "ArrowLeft") step(-1);
        }}
        onTouchStart={(event) => {
          touchX.current = event.touches[0].clientX;
        }}
        onTouchEnd={(event) => {
          if (touchX.current === null) return;
          const delta = event.changedTouches[0].clientX - touchX.current;
          touchX.current = null;
          if (Math.abs(delta) > 48) step(delta < 0 ? 1 : -1);
        }}
        className="on-dark m-0 h-dvh max-h-none w-screen max-w-none bg-dark/95 p-0 text-on-dark backdrop:bg-dark"
      >
        {current && index !== null && (
          <div className="flex h-full flex-col">
            <div className="flex items-center justify-between gap-4 p-3 sm:p-4">
              <p className="pl-2 text-base" aria-live="polite">
                <span className="sr-only">Photo </span>
                {index + 1} of {count}
              </p>
              <button
                type="button"
                onClick={close}
                autoFocus
                className="inline-flex size-12 items-center justify-center rounded-full bg-on-dark/10 hover:bg-on-dark/20"
              >
                <span className="sr-only">Close photo viewer</span>
                <CloseIcon />
              </button>
            </div>

            <div className="relative flex min-h-0 flex-1 items-center justify-center px-3 sm:px-20">
              <Image
                key={current.src}
                src={current.src}
                alt={current.alt}
                width={1600}
                height={1200}
                sizes="100vw"
                className="max-h-full w-auto max-w-full rounded-lg object-contain"
              />
              <button
                type="button"
                onClick={() => step(-1)}
                className="absolute left-2 top-1/2 inline-flex size-12 -translate-y-1/2 items-center justify-center rounded-full bg-dark/70 hover:bg-dark sm:left-4"
              >
                <span className="sr-only">Previous photo</span>
                <ArrowIcon className="rotate-180" />
              </button>
              <button
                type="button"
                onClick={() => step(1)}
                className="absolute right-2 top-1/2 inline-flex size-12 -translate-y-1/2 items-center justify-center rounded-full bg-dark/70 hover:bg-dark sm:right-4"
              >
                <span className="sr-only">Next photo</span>
                <ArrowIcon />
              </button>
            </div>

            <p className="min-h-14 px-5 py-4 text-center text-base text-on-dark-muted">
              {current.caption}
            </p>
          </div>
        )}
      </dialog>
    </>
  );
}
