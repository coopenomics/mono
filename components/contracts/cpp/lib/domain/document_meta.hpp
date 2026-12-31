#pragma once

#include <cstddef>
#include <cstdint>
#include <limits>
#include <string>
#include <vector>

/**
 * Минимальный разбор верхнего уровня JSON-объекта `document.meta`.
 *
 * Нужен контрактам только для чтения полей доверенных метаданных
 * (`registry_id`, `convert_amount` и т.п.) после сверки `meta_hash`. Полный
 * JSON-парсер тянуть в контракт незачем; поддерживаются строки, числа,
 * литералы, массивы и вложенные объекты — ровно столько, чтобы пропускать
 * чужие поля и не путать одноимённый текст внутри строк со значением ключа.
 */
namespace DocumentMeta {

inline bool is_ws(char c) {
  return c == ' ' || c == '\t' || c == '\n' || c == '\r';
}

inline void skip_ws(const std::string &json, size_t &pos) {
  while (pos < json.size() && is_ws(json[pos])) ++pos;
}

inline int hex_digit(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

inline bool parse_hex4(const std::string &json, size_t &pos, uint32_t &out) {
  if (pos + 4 > json.size()) return false;
  uint32_t value = 0;
  for (int i = 0; i < 4; ++i) {
    int digit = hex_digit(json[pos++]);
    if (digit < 0) return false;
    value = (value << 4) | static_cast<uint32_t>(digit);
  }
  out = value;
  return true;
}

inline void append_utf8(std::string &out, uint32_t cp) {
  if (cp <= 0x7F) {
    out.push_back(static_cast<char>(cp));
  } else if (cp <= 0x7FF) {
    out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else if (cp <= 0xFFFF) {
    out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else {
    out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  }
}

inline bool read_string(const std::string &json, size_t &pos, std::string *out) {
  if (pos >= json.size() || json[pos] != '"') return false;
  ++pos;
  std::string result;
  while (pos < json.size()) {
    unsigned char c = static_cast<unsigned char>(json[pos]);
    if (c == '"') {
      ++pos;
      if (out) *out = result;
      return true;
    }
    if (c < 0x20) return false;
    if (c == '\\') {
      ++pos;
      if (pos >= json.size()) return false;
      char esc = json[pos++];
      switch (esc) {
        case '"': result.push_back('"'); break;
        case '\\': result.push_back('\\'); break;
        case '/': result.push_back('/'); break;
        case 'b': result.push_back('\b'); break;
        case 'f': result.push_back('\f'); break;
        case 'n': result.push_back('\n'); break;
        case 'r': result.push_back('\r'); break;
        case 't': result.push_back('\t'); break;
        case 'u': {
          uint32_t cp = 0;
          if (!parse_hex4(json, pos, cp)) return false;
          if (cp >= 0xD800 && cp <= 0xDBFF) {
            if (pos + 2 > json.size() || json[pos] != '\\' || json[pos + 1] != 'u') return false;
            pos += 2;
            uint32_t low = 0;
            if (!parse_hex4(json, pos, low) || low < 0xDC00 || low > 0xDFFF) return false;
            cp = 0x10000 + ((cp - 0xD800) << 10) + (low - 0xDC00);
          } else if (cp >= 0xDC00 && cp <= 0xDFFF) {
            return false;
          }
          append_utf8(result, cp);
          break;
        }
        default: return false;
      }
      continue;
    }
    result.push_back(static_cast<char>(c));
    ++pos;
  }
  return false;
}

inline bool skip_number(const std::string &json, size_t &pos) {
  if (pos >= json.size()) return false;
  if (json[pos] == '-') ++pos;
  if (pos >= json.size()) return false;
  if (json[pos] == '0') {
    ++pos;
  } else if (json[pos] >= '1' && json[pos] <= '9') {
    while (pos < json.size() && json[pos] >= '0' && json[pos] <= '9') ++pos;
  } else {
    return false;
  }
  if (pos < json.size() && json[pos] == '.') {
    ++pos;
    if (pos >= json.size() || json[pos] < '0' || json[pos] > '9') return false;
    while (pos < json.size() && json[pos] >= '0' && json[pos] <= '9') ++pos;
  }
  if (pos < json.size() && (json[pos] == 'e' || json[pos] == 'E')) {
    ++pos;
    if (pos < json.size() && (json[pos] == '+' || json[pos] == '-')) ++pos;
    if (pos >= json.size() || json[pos] < '0' || json[pos] > '9') return false;
    while (pos < json.size() && json[pos] >= '0' && json[pos] <= '9') ++pos;
  }
  return true;
}

inline bool skip_literal(const std::string &json, size_t &pos, const char *literal) {
  size_t i = 0;
  while (literal[i] != '\0') {
    if (pos >= json.size() || json[pos] != literal[i]) return false;
    ++pos;
    ++i;
  }
  return true;
}

inline bool skip_value(const std::string &json, size_t &pos, int depth = 0) {
  if (depth > 32) return false;
  skip_ws(json, pos);
  if (pos >= json.size()) return false;
  char c = json[pos];
  if (c == '"') return read_string(json, pos, nullptr);
  if (c == '-' || (c >= '0' && c <= '9')) return skip_number(json, pos);
  if (c == 't') return skip_literal(json, pos, "true");
  if (c == 'f') return skip_literal(json, pos, "false");
  if (c == 'n') return skip_literal(json, pos, "null");
  if (c == '[') {
    ++pos;
    skip_ws(json, pos);
    if (pos < json.size() && json[pos] == ']') { ++pos; return true; }
    while (pos < json.size()) {
      if (!skip_value(json, pos, depth + 1)) return false;
      skip_ws(json, pos);
      if (pos >= json.size()) return false;
      if (json[pos] == ',') { ++pos; skip_ws(json, pos); continue; }
      if (json[pos] == ']') { ++pos; return true; }
      return false;
    }
    return false;
  }
  if (c == '{') {
    ++pos;
    skip_ws(json, pos);
    if (pos < json.size() && json[pos] == '}') { ++pos; return true; }
    while (pos < json.size()) {
      skip_ws(json, pos);
      if (!read_string(json, pos, nullptr)) return false;
      skip_ws(json, pos);
      if (pos >= json.size() || json[pos] != ':') return false;
      ++pos;
      if (!skip_value(json, pos, depth + 1)) return false;
      skip_ws(json, pos);
      if (pos >= json.size()) return false;
      if (json[pos] == ',') { ++pos; continue; }
      if (json[pos] == '}') { ++pos; return true; }
      return false;
    }
    return false;
  }
  return false;
}

/** Позицию значения ключа верхнего уровня объекта; false — ключа нет/дубль/JSON битый. */
inline bool find_field(const std::string &json, const std::string &key, size_t &value_pos) {
  size_t pos = 0;
  skip_ws(json, pos);
  if (pos >= json.size() || json[pos] != '{') return false;
  ++pos;
  skip_ws(json, pos);
  if (pos < json.size() && json[pos] == '}') return false;
  bool found = false;
  size_t matched_pos = 0;
  while (pos < json.size()) {
    skip_ws(json, pos);
    std::string name;
    if (!read_string(json, pos, &name)) return false;
    skip_ws(json, pos);
    if (pos >= json.size() || json[pos] != ':') return false;
    ++pos;
    skip_ws(json, pos);
    if (name == key) {
      // Повтор ключа допускал бы расхождение с JSON.parse (первое vs последнее значение).
      if (found) return false;
      found = true;
      matched_pos = pos;
    }
    if (!skip_value(json, pos)) return false;
    skip_ws(json, pos);
    if (pos >= json.size()) return false;
    if (json[pos] == ',') { ++pos; continue; }
    if (json[pos] == '}') {
      ++pos;
      skip_ws(json, pos);
      if (pos != json.size() || !found) return false;
      value_pos = matched_pos;
      return true;
    }
    return false;
  }
  return false;
}

/** Строковое поле верхнего уровня объекта. */
inline bool get_string(const std::string &json, const std::string &key, std::string &value) {
  size_t pos = 0;
  if (!find_field(json, key, pos)) return false;
  return read_string(json, pos, &value);
}

/** Неотрицательное целое поле верхнего уровня объекта (без экспоненты и дроби). */
inline bool get_uint64(const std::string &json, const std::string &key, uint64_t &value) {
  size_t pos = 0;
  if (!find_field(json, key, pos)) return false;
  if (pos >= json.size() || json[pos] < '0' || json[pos] > '9') return false;
  if (json[pos] == '0' && pos + 1 < json.size() && json[pos + 1] >= '0' && json[pos + 1] <= '9') {
    return false;
  }
  uint64_t result = 0;
  bool any = false;
  while (pos < json.size() && json[pos] >= '0' && json[pos] <= '9') {
    any = true;
    uint64_t digit = static_cast<uint64_t>(json[pos] - '0');
    if (result > (std::numeric_limits<uint64_t>::max() - digit) / 10) return false;
    result = result * 10 + digit;
    ++pos;
  }
  if (!any) return false;
  if (pos < json.size() && !is_ws(json[pos]) && json[pos] != ',' && json[pos] != '}') return false;
  value = result;
  return true;
}

/**
 * Разбирает сумму из подписанного заявления в целые единицы валюты.
 * Форма человеческая: «25 000,00 RUB», «1500.00 RUB», «25000 RUB» (пробелы,
 * в том числе неразрывные и тонкие, допустимы; разделитель дроби — точка или
 * запятая; валюта необязательна, но если указана — только expected_symbol).
 */
inline bool parse_amount_units(
    const std::string &raw,
    uint8_t precision,
    int64_t &units,
    const std::string &expected_symbol = "RUB") {
  const int64_t max_units = std::numeric_limits<int64_t>::max();
  std::string compact;
  for (size_t i = 0; i < raw.size(); ++i) {
    unsigned char c = static_cast<unsigned char>(raw[i]);
    if (c == ' ' || c == '\t' || c == '\n' || c == '\r') continue;
    if (c == 0xC2 && i + 1 < raw.size()) {
      unsigned char next = static_cast<unsigned char>(raw[i + 1]);
      if (next == 0xA0) { ++i; continue; }
    }
    if (c == 0xE2 && i + 2 < raw.size()) {
      unsigned char next1 = static_cast<unsigned char>(raw[i + 1]);
      unsigned char next2 = static_cast<unsigned char>(raw[i + 2]);
      if (next1 == 0x80 && (next2 == 0x89 || next2 == 0xAF || next2 == 0x8B)) { i += 2; continue; }
    }
    compact.push_back(static_cast<char>(c));
  }
  if (compact.empty()) return false;

  size_t pos = 0;
  int64_t whole = 0;
  bool has_whole = false;
  while (pos < compact.size() && compact[pos] >= '0' && compact[pos] <= '9') {
    has_whole = true;
    int digit = compact[pos] - '0';
    if (whole > (max_units - digit) / 10) return false;
    whole = whole * 10 + digit;
    ++pos;
  }
  if (!has_whole) return false;

  std::vector<int> fraction;
  if (pos < compact.size() && (compact[pos] == '.' || compact[pos] == ',')) {
    ++pos;
    while (pos < compact.size() && compact[pos] >= '0' && compact[pos] <= '9') {
      fraction.push_back(compact[pos] - '0');
      ++pos;
    }
    if (fraction.empty()) return false;
  }

  const std::string tail = compact.substr(pos);
  if (!tail.empty() && tail != expected_symbol) return false;

  if (fraction.size() > precision) {
    for (size_t i = precision; i < fraction.size(); ++i) {
      if (fraction[i] != 0) return false;
    }
    fraction.resize(precision);
  }
  while (fraction.size() < precision) fraction.push_back(0);

  int64_t scale = 1;
  for (uint8_t i = 0; i < precision; ++i) {
    if (scale > max_units / 10) return false;
    scale *= 10;
  }
  if (whole > max_units / scale) return false;
  int64_t result = whole * scale;
  int64_t fraction_value = 0;
  for (int digit : fraction) fraction_value = fraction_value * 10 + digit;
  if (result > max_units - fraction_value) return false;
  units = result + fraction_value;
  return true;
}

} // namespace DocumentMeta
