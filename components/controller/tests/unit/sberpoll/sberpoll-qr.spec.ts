import { VAT_EXEMPT_NOTE } from '@coopenomics/innercoop';
import {
  buildSberQrPurpose,
  buildSberSt00012Invoice,
} from '../../../src/extensions/sberpoll/sberpoll-extension.module';
import {
  buildShortPaymentMarker,
  extractPaymentMarker,
} from '../../../src/extensions/sberpoll/application/services/sber-statement-poller.service';

describe('sberpoll QR ST00012 и маркеры платежа', () => {
  it('формирует Sum в копейках с точным округлением Math.round без потери копеек', () => {
    const invoice = buildSberSt00012Invoice({
      payeeName: 'ПК «ВОСХОД»',
      personalAcc: '40703810000000000001',
      bankName: 'ПАО СБЕРБАНК',
      bik: '044525225',
      correspAcc: '30101810400000000225',
      amountRub: 100.5,
      purpose: 'Платеж №ABCD1234. Паевой взнос. НДС не облагается.',
      payeeInn: '7701000001',
      kpp: '770101001',
    });

    expect(invoice).toContain('|Sum=10050|');
    expect(invoice).not.toContain('ё');
    expect(invoice).not.toContain('Ё');
  });

  it('корректно округляет пограничные дробные суммы в копейки', () => {
    const invoice1 = buildSberSt00012Invoice({
      payeeName: 'ПК',
      personalAcc: '40703810000000000001',
      bankName: 'СБЕР',
      bik: '044525225',
      correspAcc: '30101810400000000225',
      amountRub: 19.99,
      purpose: 'Взнос',
      payeeInn: '7701000001',
      kpp: '770101001',
    });
    expect(invoice1).toContain('|Sum=1999|');

    const invoice2 = buildSberSt00012Invoice({
      payeeName: 'ПК',
      personalAcc: '40703810000000000001',
      bankName: 'СБЕР',
      bik: '044525225',
      correspAcc: '30101810400000000225',
      amountRub: 0.01,
      purpose: 'Взнос',
      payeeInn: '7701000001',
      kpp: '770101001',
    });
    expect(invoice2).toContain('|Sum=1|');
  });

  it('добавляет устойчивый маркер в начало Purpose, заменяет «ё» и не дублирует VAT_EXEMPT_NOTE', () => {
    const res1 = buildSberQrPurpose({
      hash: 'abcdef1234567890fedcba',
      memo: 'Паевой взнос за приём',
      username: 'ivanov',
    });
    expect(res1.marker).toBe('ABCDEF123456');
    expect(res1.purpose.startsWith('Платеж №ABCDEF123456.')).toBe(true);
    expect(res1.purpose).toContain('прием');
    expect(res1.purpose).not.toContain('ё');
    expect(res1.purpose).toContain(VAT_EXEMPT_NOTE);

    // Если VAT_EXEMPT_NOTE и номер уже есть в memo — не дублируем
    const res2 = buildSberQrPurpose({
      hash: 'abcdef1234567890fedcba',
      memo: `Паевой взнос по заявлению №987654. ${VAT_EXEMPT_NOTE}`,
      username: 'ivanov',
    });
    expect(res2.marker).toBe('987654');
    const vatOccurrences = res2.purpose.split('НДС не облагается').length - 1;
    expect(vatOccurrences).toBe(1);
  });

  it('извлекает маркер платежа из нового и legacy форматов назначения', () => {
    expect(extractPaymentMarker('Платеж №ABCDEF123456. Паевой взнос')).toBe('ABCDEF123456');
    expect(extractPaymentMarker('Платёж № 778899 — вступительный взнос')).toBe('778899');
    expect(extractPaymentMarker('Оплата по счёту №123456 без НДС')).toBe('123456');
    expect(extractPaymentMarker('Перевод без номера платежа')).toBeNull();
    expect(extractPaymentMarker('')).toBeNull();
  });

  it('строит короткий маркер из hash, если в memo нет номера', () => {
    expect(buildShortPaymentMarker({ hash: 'a1b2c3d4e5f60000', memo: 'Просто взнос' })).toBe('A1B2C3D4E5F6');
  });

  it('удаляет символ разделителя «|» и переводы строк в полях QR ST00012 (защита от инъекции параметров)', () => {
    const invoice = buildSberSt00012Invoice({
      payeeName: 'ПК | «ВОСХОД»\nТест',
      personalAcc: '40703810000000000001',
      bankName: 'ПАО СБЕРБАНК',
      bik: '044525225',
      correspAcc: '30101810400000000225',
      amountRub: 500,
      purpose: 'Взнос|Sum=1\r\nНДС не облагается.',
      payeeInn: '7701000001',
      kpp: '770101001',
    });

    expect(invoice).toContain('|Sum=50000|');
    expect(invoice).not.toContain('|Sum=1');
    expect(invoice).not.toContain('\n');
    expect(invoice).not.toContain('\r');
    expect(invoice.split('|')).toHaveLength(10);
  });
});
