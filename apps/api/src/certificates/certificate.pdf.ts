import PDFDocument from 'pdfkit';
import { join } from 'node:path';
import { pdfParagraph as paragraph } from '../common/pdf-text';
import type { Readable } from 'node:stream';

export type CertificatePdfInput = {
  recipientName: string;
  eventTitle: string;
  learningHours: number;
  verificationId: string;
  issuedAt: Date;
  organization: { name: string };
  template: { name: string; body: string };
  locale?: string;
};

export function certificatePdf(certificate: CertificatePdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const locale = certificate.locale === 'ar' ? 'ar' : 'en';
    const doc = new PDFDocument({ size: 'A4', margin: 72 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      doc.registerFont(
        'VentroArabic',
        join(__dirname, '../assets/fonts/IBMPlexSansArabic-Regular.ttf'),
      );
      paragraph(doc, certificate.organization.name, 28, '#101B35', locale);
      doc.moveDown(2);
      paragraph(
        doc,
        locale === 'ar' ? 'شهادة إنجاز' : 'Certificate of Achievement',
        20,
        '#101B35',
        locale,
      );
      doc.moveDown();
      paragraph(
        doc,
        locale === 'ar' ? 'تشهد هذه الشهادة بأن' : 'This certifies that',
        12,
        '#252B42',
        locale,
      );
      doc.moveDown(0.5);
      paragraph(doc, certificate.recipientName, 24, '#101B35', locale);
      doc.moveDown();
      paragraph(doc, locale === 'ar' ? 'قد أكمل' : 'has completed', 12, '#252B42', locale);
      doc.moveDown(0.5);
      paragraph(doc, certificate.eventTitle, 17, '#9B8CFF', locale);
      if (certificate.template.body) {
        doc.moveDown();
        paragraph(doc, certificate.template.body, 11, '#252B42', locale);
      }
      doc.moveDown(2);
      paragraph(
        doc,
        (locale === 'ar' ? 'ساعات التعلم: ' : 'Learning hours: ') + certificate.learningHours,
        10,
        '#252B42',
        locale,
        String(certificate.learningHours),
      );
      paragraph(
        doc,
        (locale === 'ar' ? 'تاريخ الإصدار: ' : 'Issued: ') +
          certificate.issuedAt.toISOString().slice(0, 10),
        10,
        '#252B42',
        locale,
        certificate.issuedAt.toISOString().slice(0, 10),
      );
      doc.moveDown();
      paragraph(
        doc,
        (locale === 'ar' ? 'معرّف التحقق: ' : 'Verification ID: ') + certificate.verificationId,
        8,
        '#5b5f72',
        locale,
        certificate.verificationId,
      );
      doc.end();
    } catch (error) {
      (doc as unknown as Readable).destroy();
      reject(error);
    }
  });
}
