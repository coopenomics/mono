#pragma once

#include <eosio/crypto.hpp>
#include <eosio/eosio.hpp>
#include <string>
#include <vector>

using namespace eosio;

struct document {
  checksum256 hash;
  public_key public_key;
  signature signature;
  std::string meta;
};

struct signature_info {
  uint32_t id;
  checksum256 signed_hash;
  name signer;
  public_key public_key;
  signature signature;
  time_point_sec signed_at;
  std::string meta;
};

struct document2 {
  std::string version;
  checksum256 hash;
  checksum256 doc_hash;
  checksum256 meta_hash;
  std::string meta;
  std::vector<signature_info> signatures;
};

namespace DocumentCoreDetail {
  /// Общий хэш документа в hex нижним регистром — как его подписывает SDK.
  inline std::string checksum256_hex_lower(const checksum256 &value) {
    const auto bytes = value.extract_as_byte_array();
    static const char *digits = "0123456789abcdef";
    std::string out;
    out.reserve(64);
    for (const auto byte : bytes) {
      out.push_back(digits[(byte >> 4) & 0x0f]);
      out.push_back(digits[byte & 0x0f]);
    }
    return out;
  }

  inline std::string checksum256_hex_upper(const checksum256 &value) {
    const auto bytes = value.extract_as_byte_array();
    static const char *digits = "0123456789ABCDEF";
    std::string out;
    out.reserve(64);
    for (const auto byte : bytes) {
      out.push_back(digits[(byte >> 4) & 0x0f]);
      out.push_back(digits[byte & 0x0f]);
    }
    return out;
  }

  /**
   * Подпись относится к этому документу и времени подписания.
   *
   * Цепочка SDK: signed_hash = sha256(hash_hex_lower || signed_at).
   */
  inline bool signature_matches_document(const document2 &doc, const signature_info &sig) {
    const std::string payload = checksum256_hex_lower(doc.hash) + sig.signed_at.to_string();
    return sig.signed_hash == eosio::sha256(payload.data(), static_cast<uint32_t>(payload.size()));
  }

  /// meta_hash = sha256(отправленных в цепь байтов meta): строка meta должна совпадать с подписанным исходником.
  inline bool meta_matches_hash(const document2 &doc) {
    return doc.meta_hash == eosio::sha256(doc.meta.data(), static_cast<uint32_t>(doc.meta.size()));
  }

  /**
   * Цепочка SDK: hash = sha256(meta_hash_hex || doc_hash_hex). При подписании
   * hex пишутся в том регистре, в каком пришли (meta_hash — нижний, doc_hash —
   * из фабрики, обычно верхний), поэтому допускаем варианты регистра.
   */
  inline bool hash_matches_chain(const document2 &doc) {
    const std::string mh_lower = checksum256_hex_lower(doc.meta_hash);
    const std::string mh_upper = checksum256_hex_upper(doc.meta_hash);
    const std::string dh_lower = checksum256_hex_lower(doc.doc_hash);
    const std::string dh_upper = checksum256_hex_upper(doc.doc_hash);
    auto matches = [&doc](const std::string &payload) {
      return doc.hash == eosio::sha256(payload.data(), static_cast<uint32_t>(payload.size()));
    };
    return matches(mh_lower + dh_lower) || matches(mh_lower + dh_upper)
        || matches(mh_upper + dh_lower) || matches(mh_upper + dh_upper);
  }
} // namespace DocumentCoreDetail

bool is_empty_document(const document2 &doc) {
  return doc.hash == checksum256{};
}

void verify_document_or_fail(
    const document2 &doc,
    const std::vector<name> &required_signers = {}) {
  eosio::check(!is_empty_document(doc),
               "DOCUMENT_HASH_REQUIRED: Хэш документа не может быть пустым");
  eosio::check(!doc.signatures.empty(),
               "DOCUMENT_SIGNATURES_REQUIRED: Документ должен содержать хотя бы одну подпись");
  eosio::check(DocumentCoreDetail::meta_matches_hash(doc),
               "DOCUMENT_META_HASH_MISMATCH: Метаданные документа не соответствуют подписанному meta_hash");
  eosio::check(DocumentCoreDetail::hash_matches_chain(doc),
               "DOCUMENT_HASH_CHAIN_MISMATCH: Общий хэш документа не соответствует meta_hash и doc_hash");
  for (const auto &sig : doc.signatures) {
    eosio::check(DocumentCoreDetail::signature_matches_document(doc, sig),
                 "DOCUMENT_SIGNED_HASH_MISMATCH: Подпись не относится к этому документу или времени подписания");
    assert_recover_key(sig.signed_hash, sig.signature, sig.public_key);
  }
  if (!required_signers.empty()) {
    for (const auto &required : required_signers) {
      bool found = false;
      for (const auto &sig : doc.signatures) {
        if (sig.signer == required) {
          found = true;
          break;
        }
      }
      check(found,
            ("Не найдена подпись от обязательного подписанта: " + required.to_string()).c_str());
    }
  }
}

/**
 * Подписи, сделанные от имени @p signer, поставлены ключом его разрешения
 * @p permission. `verify_document_or_fail` сверяет подпись только с ключом,
 * приложенным к ней, — без этой проверки чужим ключом можно подписать документ
 * от имени пайщика. Подписи других подписантов (заверение кооператива и т.п.)
 * не трогаются; наличие подписи @p signer здесь не требуется.
 */
void verify_signer_keys_or_fail(const document2 &doc, name signer, name permission = "active"_n) {
  for (const auto &sig : doc.signatures) {
    if (sig.signer == signer) {
      assert_recover_key_account(sig.signed_hash, sig.signature, sig.public_key, signer, permission);
    }
  }
}
