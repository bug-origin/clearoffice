import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { IconButton } from "@mason-ui/react/button";
import { Surface } from "@mason-ui/react/surface";
import { masonEaseOut } from "@mason-ui/react/motion";
import { ChevronLeft, ChevronRight, FileText, X } from "lucide-react";
import type { LiteDeck } from "@/types/slides";
import { setWindowFullscreen } from "@/bridge/tauri";
import { useI18n } from "@/i18n";
import { SlideStage } from "./SlideCanvas";

export function SlidePlayMode({ deck, initialIndex, onExit }: { deck: LiteDeck; initialIndex: number; onExit: (lastIndex: number) => void }) {
  const { t } = useI18n();
  const [index, setIndex] = useState(Math.min(Math.max(0, initialIndex), Math.max(0, deck.slides.length - 1)));
  const [dir, setDir] = useState(1);
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [showHud, setShowHud] = useState(true);
  const [showNotes, setShowNotes] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const hudTimer = useRef<number | null>(null);
  const idxRef = useRef(index); idxRef.current = index;

  const exitPlay = useCallback(() => { setWindowFullscreen(false); onExit(idxRef.current); }, [onExit]);
  const go = useCallback((d: number) => {
    const cur = idxRef.current;
    const n = Math.min(Math.max(0, cur + d), deck.slides.length - 1);
    if (n !== cur) {
      setDir(d >= 0 ? 1 : -1);
      setIndex(n);
    }
  }, [deck.slides.length]);

  useEffect(() => {
    setWindowFullscreen(true);
    rootRef.current?.focus();
    const onR = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onR);
    return () => { window.removeEventListener("resize", onR); setWindowFullscreen(false); };
  }, []);

  useEffect(() => {
    const onK = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); exitPlay(); }
      else if (["ArrowRight", "ArrowDown", " ", "PageDown", "Enter"].includes(e.key)) { e.preventDefault(); e.stopPropagation(); go(1); }
      else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) { e.preventDefault(); e.stopPropagation(); go(-1); }
      else if (e.key === "Home") { e.preventDefault(); e.stopPropagation(); setDir(-1); setIndex(0); }
      else if (e.key === "End") { e.preventDefault(); e.stopPropagation(); setDir(1); setIndex(deck.slides.length - 1); }
      else if (e.key.toLowerCase() === "n") setShowNotes((v) => !v);
    };
    window.addEventListener("keydown", onK, true);
    return () => window.removeEventListener("keydown", onK, true);
  }, [exitPlay, go, deck.slides.length]);

  const wakeHud = useCallback(() => {
    setShowHud(true);
    if (hudTimer.current) window.clearTimeout(hudTimer.current);
    hudTimer.current = window.setTimeout(() => setShowHud(false), 2400);
  }, []);
  useEffect(() => { wakeHud(); return () => { if (hudTimer.current) window.clearTimeout(hudTimer.current); }; }, [wakeHud]);

  const slide = deck.slides[index] ?? deck.slides[0];
  return (
    <div ref={rootRef} tabIndex={-1} onMouseMove={wakeHud} onClick={() => go(1)} className="fixed inset-0 z-50 bg-[#08090B] flex items-center justify-center overflow-hidden select-none cursor-pointer focus:outline-none">
      <AnimatePresence mode="wait" initial={false} custom={dir}>
        <motion.div key={slide.id} custom={dir} initial={{ opacity: 0, x: dir > 0 ? 18 : -18, scale: 0.992 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: dir > 0 ? -14 : 14, scale: 0.992 }} transition={{ duration: 0.2, ease: masonEaseOut }} className="shadow-2xl">
          <SlideStage slide={slide} width={deck.width} height={deck.height} scale={Math.min(vp.w / deck.width, vp.h / deck.height)} interactive={false} />
        </motion.div>
      </AnimatePresence>

      <AnimatePresence>
        {showNotes && slide.notes && (
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.16, ease: masonEaseOut }} onClick={(e) => e.stopPropagation()} className="fixed bottom-20 left-1/2 -translate-x-1/2 max-w-[640px] w-[88vw] z-50">
            <Surface variant="plate" radius="lg" padding="md" className="text-[13px] leading-relaxed text-mason-ink shadow-2xl whitespace-pre-wrap">{slide.notes}</Surface>
          </motion.div>
        )}
      </AnimatePresence>

      <motion.div animate={{ opacity: showHud ? 1 : 0, y: showHud ? 0 : 12 }} transition={{ duration: 0.18, ease: masonEaseOut }} onClick={(e) => e.stopPropagation()} className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-50 ${showHud ? "pointer-events-auto" : "pointer-events-none"}`}>
        <Surface variant="plate" radius="lg" padding="none" className="rounded-full px-2 py-1.5 flex items-center gap-1.5 shadow-2xl">
          <IconButton label={t("slides.prevSlide")} variant="ghost" size="sm" isDisabled={index === 0} onPress={() => go(-1)} className="w-7 h-7"><ChevronLeft className="w-4 h-4" /></IconButton>
          <span className="px-2 text-[12px] font-mason-mono tabular-nums text-mason-ink">{index + 1} / {deck.slides.length}</span>
          <IconButton label={t("slides.nextSlide")} variant="ghost" size="sm" isDisabled={index >= deck.slides.length - 1} onPress={() => go(1)} className="w-7 h-7"><ChevronRight className="w-4 h-4" /></IconButton>
          {slide.notes && <IconButton label={t("slides.notesTip")} variant={showNotes ? "primary" : "ghost"} size="sm" onPress={() => setShowNotes((v) => !v)} className="w-7 h-7"><FileText className="w-3.5 h-3.5" /></IconButton>}
          <div className="w-[1px] h-4 bg-mason-border mx-0.5" />
          <IconButton label={t("slides.exitPlay")} variant="ghost" size="sm" onPress={exitPlay} className="w-7 h-7"><X className="w-4 h-4" /></IconButton>
        </Surface>
      </motion.div>
    </div>
  );
}
