// Сценарий: параметры кооператива — поля, которые фабрика подставляет в документы.
import { onePage } from '../../lib/chairman.mjs';

const s = onePage({
  feature: 'chairman.cooperativeVars',
  title: 'Параметры кооператива',
  doc: 'cooperative-params',
  p: 'settings/vars',
  description: 'Параметры кооператива: наименование и ОПФ в трёх падежах, устав и политика конфиденциальности, контакты, паспортные данные, реквизиты протоколов утверждения документов. Кнопка «Сохранить» применяет значения к новым документам.',
});

export const meta = s.meta;
export default s.run;
