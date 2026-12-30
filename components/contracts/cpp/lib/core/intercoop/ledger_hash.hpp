#pragma once

#include <array>
#include <cstdint>
#include <string>

#include <eosio/asset.hpp>
#include <eosio/crypto.hpp>
#include <eosio/name.hpp>

namespace Intercoop {

/**
 * @brief Кодирует 32 байта checksum256 в 64-символьную hex-строку в нижнем регистре.
 * Без sprintf/локалей — детерминированный ASCII для WASM.
 */
inline std::string checksum_to_hex_lower(const eosio::checksum256& hash) {
  static constexpr char HEX[] = "0123456789abcdef";
  const auto bytes = hash.extract_as_byte_array();
  std::string out;
  out.resize(64);
  for (size_t i = 0; i < 32; ++i) {
    const uint8_t b = bytes[i];
    out[2 * i]     = HEX[b >> 4];
    out[2 * i + 1] = HEX[b & 0x0F];
  }
  return out;
}

/**
 * @brief Композитный ключ ребра: sha256("<peer_chain_id_lower>:<peer_account>").
 * Исключает коллизии одинаковых имён аккаунтов в разных подсетях COOPOS.
 */
inline eosio::checksum256 compute_edge_key(const eosio::checksum256& peer_chain_id,
                                           eosio::name peer_account) {
  std::string preimage;
  preimage.reserve(64 + 1 + 13);
  preimage += checksum_to_hex_lower(peer_chain_id);
  preimage.push_back(':');
  preimage += peer_account.to_string();
  return eosio::sha256(preimage.data(), preimage.size());
}

/**
 * @brief Детерминированный 64-битный первичный ключ строки links из первых 8 байт
 *        edge_key (little-endian). Обеспечивает O(1) поиск по первичному индексу
 *        без дополнительного secondary index256 (экономия 152 Б RAM на ребро).
 *        При чтении контракт всегда сверяет все 256 бит `row.edge_key == edge_key`.
 */
inline uint64_t edge_id_of(const eosio::checksum256& edge_key) {
  const auto bytes = edge_key.extract_as_byte_array();
  uint64_t id = 0;
  for (size_t i = 0; i < 8; ++i) {
    id |= (static_cast<uint64_t>(bytes[i]) << (8 * i));
  }
  return id;
}

/**
 * @brief Формирует симметричную каноническую ASCII-строку JCS (RFC 8785)
 *        записи обязательства в двусторонней книге ребра.
 *
 * Ключи отсортированы строго лексикографически без пробелов:
 *   amount, app, creditor, debtor, doc_hash, op_ref, seq.
 * Абсолютные debtor/creditor (<chain_hex>:<account>) гарантируют байт-в-байт
 * совпадение JCS и бегущего хэша H_n на обеих сторонах ребра.
 */
inline std::string build_obligation_jcs(const eosio::asset& amount,
                                        eosio::name app,
                                        const eosio::checksum256& creditor_chain_id,
                                        eosio::name creditor_account,
                                        const eosio::checksum256& debtor_chain_id,
                                        eosio::name debtor_account,
                                        const eosio::checksum256& doc_hash,
                                        const eosio::checksum256& op_ref,
                                        uint64_t seq) {
  std::string jcs;
  jcs.reserve(384);
  jcs += "{\"amount\":\"";
  jcs += amount.to_string();
  jcs += "\",\"app\":\"";
  jcs += app.to_string();
  jcs += "\",\"creditor\":\"";
  jcs += checksum_to_hex_lower(creditor_chain_id);
  jcs.push_back(':');
  jcs += creditor_account.to_string();
  jcs += "\",\"debtor\":\"";
  jcs += checksum_to_hex_lower(debtor_chain_id);
  jcs.push_back(':');
  jcs += debtor_account.to_string();
  jcs += "\",\"doc_hash\":\"";
  jcs += checksum_to_hex_lower(doc_hash);
  jcs += "\",\"op_ref\":\"";
  jcs += checksum_to_hex_lower(op_ref);
  jcs += "\",\"seq\":";
  jcs += std::to_string(seq);
  jcs.push_back('}');
  return jcs;
}

/**
 * @brief Вычисляет очередной бегущий контрольный хэш книги ребра:
 *        H_n = sha256(raw32(H_{n-1}) || utf8(JCS(entry_n))),
 *        где H_0 = 32 нулевых байта ("0" * 64).
 */
inline eosio::checksum256 next_ledger_hash(const eosio::checksum256& prev_hash,
                                           const std::string& jcs) {
  const auto prev_bytes = prev_hash.extract_as_byte_array();
  std::string buf;
  buf.resize(32 + jcs.size());
  for (size_t i = 0; i < 32; ++i) {
    buf[i] = static_cast<char>(prev_bytes[i]);
  }
  for (size_t i = 0; i < jcs.size(); ++i) {
    buf[32 + i] = jcs[i];
  }
  return eosio::sha256(buf.data(), buf.size());
}

} // namespace Intercoop
