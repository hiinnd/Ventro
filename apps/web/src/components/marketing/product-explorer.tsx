'use client';

import { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { Locale } from '@ventro/types';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@ventro/ui/selection';
import { text } from '../../lib/marketing/site';
import { journey, ProductScene } from './product-scene';

export function ProductExplorer({ locale }: { locale: Locale }) {
  const [selected, setSelected] = useState('7');
  const reducedMotion = useReducedMotion();
  const t = (en: string, ar: string) => text(locale, en, ar);
  const items = [
    [t('Organizer dashboard', 'لوحة المنظّم'), 7],
    ...journey.map((item, index) => [item[locale === 'ar' ? 1 : 0], index]),
  ] as [string, number][];
  return (
    <section className="c-explorer m-section" aria-labelledby="explorer-title">
      <div className="m-container">
        <div className="c-explorer-heading">
          <div>
            <span className="c-eyebrow">
              {t('THE TOOLS BEHIND THE MOMENT', 'الأدوات وراء كل لحظة')}
            </span>
            <h2 id="explorer-title">{t('Beautifully connected.', 'ترابط بتصميم جميل.')}</h2>
          </div>
          <p>
            {t(
              'A closer look at the VENTRO workspace. Explore sample screens inspired by the product’s existing tools.',
              'نظرة أقرب إلى مساحة VENTRO. استكشف شاشات توضيحية مستوحاة من أدوات المنتج الحالية.',
            )}
          </p>
        </div>
        <Tabs
          value={selected}
          onValueChange={setSelected}
          dir={locale === 'ar' ? 'rtl' : 'ltr'}
          className="c-explorer-tabs"
        >
          <TabsList aria-label={t('Explore VENTRO tools', 'استكشف أدوات VENTRO')}>
            {items.map(([label, index]) => (
              <TabsTrigger value={String(index)} key={index}>
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
          {items.map(([label, index]) => (
            <TabsContent value={String(index)} key={index} aria-label={label}>
              <motion.div
                key={`${index}-${selected === String(index)}`}
                initial={
                  reducedMotion || selected !== String(index)
                    ? false
                    : { opacity: 0.75, y: 8, scale: 0.99 }
                }
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: reducedMotion ? 0 : 0.32, ease: [0.22, 1, 0.36, 1] }}
              >
                <ProductScene step={index} locale={locale} />
              </motion.div>
            </TabsContent>
          ))}
        </Tabs>
        <p className="c-explorer-note">
          {t(
            'Product previews only. These controls do not publish events, issue credentials, or send live votes.',
            'معاينات للمنتج فقط. لا تنشر هذه الأدوات فعاليات أو تصدر معرّفات أو ترسل تصويتًا فعليًا.',
          )}
        </p>
      </div>
    </section>
  );
}
