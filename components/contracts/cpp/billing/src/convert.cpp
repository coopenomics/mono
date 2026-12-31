using namespace eosio;

namespace {

const int64_t MAX_ASSET_UNITS = 9223372036854775807LL;

bool is_digit_char(char c) {
  return c >= '0' && c <= '9';
}

bool extract_meta_string(const std::string& meta, const std::string& key, std::string& value) {
  const std::string quoted_key = "\"" + key + "\"";
  size_t pos = meta.find(quoted_key);
  if (pos == std::string::npos) return false;
  pos += quoted_key.size();
  while (pos < meta.size() && (meta[pos] == ' ' || meta[pos] == '\t' || meta[pos] == '\n' || meta[pos] == '\r')) ++pos;
  if (pos >= meta.size() || meta[pos] != ':') return false;
  ++pos;
  while (pos < meta.size() && (meta[pos] == ' ' || meta[pos] == '\t' || meta[pos] == '\n' || meta[pos] == '\r')) ++pos;
  if (pos >= meta.size() || meta[pos] != '"') return false;
  ++pos;
  std::string result;
  while (pos < meta.size() && meta[pos] != '"') {
    if (meta[pos] == '\\') return false;
    result.push_back(meta[pos]);
    ++pos;
  }
  if (pos >= meta.size()) return false;
  value = result;
  return true;
}

/**
 * Разбирает сумму из подписанного заявления в целые единицы валюты кооператива.
 * Форма в заявлении человеческая: «25 000,00 RUB», «1500.00 RUB», «25000 RUB»
 * (пробелы, в том числе неразрывные, допустимы; разделитель дробной части —
 * точка или запятая; валюта необязательна, но если указана — только RUB).
 */
bool parse_meta_amount(const std::string& raw, uint8_t precision, int64_t& units) {
  std::string compact;
  for (size_t i = 0; i < raw.size(); ++i) {
    unsigned char c = static_cast<unsigned char>(raw[i]);
    if (c == ' ' || c == '\t' || c == '\n' || c == '\r') continue;
    if (c == 0xC2 && i + 1 < raw.size()) {
      unsigned char next = static_cast<unsigned char>(raw[i + 1]);
      if (next == 0xA0 || next == 0xAF) {
        ++i;
        continue;
      }
    }
    if (c == 0xE2 && i + 2 < raw.size()) {
      unsigned char next1 = static_cast<unsigned char>(raw[i + 1]);
      unsigned char next2 = static_cast<unsigned char>(raw[i + 2]);
      if (next1 == 0x80 && (next2 == 0xAF || next2 == 0x8B)) {
        i += 2;
        continue;
      }
    }
    compact.push_back(static_cast<char>(c));
  }
  if (compact.empty()) return false;

  size_t pos = 0;
  int64_t whole = 0;
  bool has_whole = false;
  while (pos < compact.size() && is_digit_char(compact[pos])) {
    has_whole = true;
    int digit = compact[pos] - '0';
    if (whole > (MAX_ASSET_UNITS - digit) / 10) return false;
    whole = whole * 10 + digit;
    ++pos;
  }
  if (!has_whole) return false;

  std::vector<int> fraction;
  if (pos < compact.size() && (compact[pos] == '.' || compact[pos] == ',')) {
    ++pos;
    while (pos < compact.size() && is_digit_char(compact[pos])) {
      fraction.push_back(compact[pos] - '0');
      ++pos;
    }
    if (fraction.empty()) return false;
  }

  const std::string tail = compact.substr(pos);
  if (!tail.empty() && tail != "RUB") return false;

  if (fraction.size() > precision) {
    for (size_t i = precision; i < fraction.size(); ++i) {
      if (fraction[i] != 0) return false;
    }
    fraction.resize(precision);
  }
  while (fraction.size() < precision) fraction.push_back(0);

  int64_t scale = 1;
  for (uint8_t i = 0; i < precision; ++i) {
    if (scale > MAX_ASSET_UNITS / 10) return false;
    scale *= 10;
  }
  if (whole > MAX_ASSET_UNITS / scale) return false;
  int64_t result = whole * scale;
  int64_t fraction_value = 0;
  for (int digit : fraction) fraction_value = fraction_value * 10 + digit;
  if (result > MAX_ASSET_UNITS - fraction_value) return false;
  units = result + fraction_value;
  return true;
}

} // namespace

/**
 * @brief Конвертация паевого взноса пайщика в членский на биллинг-кошелёк.
 *
 * Пайщик подаёт подписанное заявление (document2) «прошу транслировать мой
 * паевой взнос в членский за использование инфраструктуры». Контракт одним
 * движением ledger2 (`o.bil.fund`) переводит средства с паевого кошелька
 * `w.wal.share[username]` на биллинг-кошелёк `w.wal.bill[username]` (оба
 * USER_SHARED в леджере кооператива-оператора @p coopname): паевой взнос
 * (возвратный) превращается в членский (целевой, невозвратный), зарезервированный
 * под оплату подписок (как time-, так и package-вариантов). Членский взнос
 * целевой, поэтому последующие списания (`pay` для time-подписок,
 * `converttoaxn` для пакетных) отдельных распоряжений пайщика уже не требуют.
 *
 * @param coopname     Кооператив-оператор, в чьём леджере живёт биллинг (на
 *                     платформе — Восход/network_lead(); его подписью релеит бэкенд
 *                     после JWT пайщика).
 * @param username     Пайщик, чей паевой конвертируется (L3-разрез обоих
 *                     кошельков; для кооперативов-спиц username = их coopname).
 * @param amount       Сумма конвертации (RUB, > 0).
 * @param convert_hash Детерминированный sha256-якорь процесса конвертации
 *                     (coopname, username, amount, anchor). Используется как
 *                     process_hash ledger2-операции и как package_hash в
 *                     Soviet::make_complete_document — по нему документ
 *                     находится в реестре кооператива. Обеспечивает связность
 *                     процесса и идемпотентность на уровне soviet-реестра.
 * @param document     Подписанное пайщиком заявление (обязательно, непустой hash).
 *
 * @ingroup public_billing_actions
 * @note Авторизация требуется от аккаунта: @p coopname
 */
void billing::convert(name coopname, name username, asset amount,
                      checksum256 convert_hash, document2 document) {
  require_auth(coopname);

  // Плательщик должен быть кооперативом (presence-only, без статуса).
  Billing::assert_payer_is_cooperative(coopname);

  check(amount.is_valid() && amount.amount > 0, "Сумма конвертации должна быть положительной");
  check(amount.symbol == _root_govern_symbol, "Неверный символ валюты для конвертации");
  check(convert_hash != checksum256{}, "convert_hash обязателен (детерминированный якорь процесса)");

  // Заявление обязательно и должно быть подписано пайщиком. Ловушка: пустой
  // checksum256 ломает ABI-кодирование/верификацию — документ должен быть реальным.
  check(!is_empty_document(document), "BILLING_CONVERT_STATEMENT_REQUIRED: Заявление на конвертацию обязательно (пустой документ недопустим)");
  Document::validate_registry_id(document, 1095);
  verify_document_or_fail(document, std::vector<name>{username});
  // Заявление подписывает сам пайщик. Транзакцию шлёт кооператив, поэтому ключ сверяется с аккаунтом.
  verify_signer_keys_or_fail(document, username);

  std::string statement_amount_raw;
  check(
    extract_meta_string(document.meta, "convert_amount", statement_amount_raw),
    "BILLING_CONVERT_STATEMENT_AMOUNT_MISSING: В подписанном заявлении не указана сумма конвертации"
  );
  int64_t statement_amount = 0;
  check(
    parse_meta_amount(statement_amount_raw, _root_govern_symbol.precision(), statement_amount),
    "BILLING_CONVERT_STATEMENT_AMOUNT_INVALID: Не удалось разобрать сумму конвертации из подписанного заявления"
  );
  check(
    statement_amount == amount.amount,
    "BILLING_CONVERT_AMOUNT_MISMATCH: Сумма конвертации расходится с суммой в подписанном заявлении"
  );

  const std::string memo =
      "Трансляция паевого взноса в членский на биллинг-кошелёк, пайщик=" + username.to_string();

  Ledger2::apply(
    _billing,
    coopname,
    operations::billing::CONVERT,
    processes::billing::CONVERT,
    amount,
    username,
    convert_hash,
    memo
  );

  // Фиксируем заявление в общем реестре документов кооператива (newsubmitted +
  // newresolved в soviet — как в registrator::regcoop / capital::createpinv /
  // soviet::converttoaxn). action_name = operations::billing::CONVERT
  // (= "o.bil.fund"_n) — уникальное имя ledger2-операции, не пересекается с
  // generic "convert"_n из других контрактов. package_hash = convert_hash —
  // документ привязан к конкретному процессу; повтор с тем же convert_hash на
  // уровне soviet-реестра идемпотентен.
  Soviet::make_complete_document(
    _billing,
    coopname,
    username,
    operations::billing::CONVERT,
    convert_hash,
    document
  );
}
