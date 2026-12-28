/**
 * @brief Подтверждение одобрения документа
 * Подтверждает одобрение документа и выполняет соответствующий обратный вызов.
 * Удаляет запись об одобрении после успешного выполнения.
 * @param coopname Наименование кооператива
 * @param username Наименование пользователя, подтверждающего одобрение
 * @param approval_hash Хеш одобрения для подтверждения
 * @param approved_document Подтвержденный документ (опционально, может быть пустым только если заявление пустое)
 * @ingroup public_actions
 * @ingroup public_soviet_actions

 * @note Авторизация требуется от аккаунта: @p username
 */
void soviet::confirmapprv(eosio::name coopname, eosio::name username, checksum256 approval_hash, std::optional<document2> approved_document, eosio::binary_extension<eosio::name> permission)
{
   require_auth(coopname);

   auto exist_approval = Approver::get_approval(coopname, approval_hash);
   eosio::check(exist_approval.has_value(), "Апррувал не найден с указанным хэшем");

   auto soviet = get_board_by_type_or_fail(coopname, "soviet"_n);
   auto chairman = soviet.get_chairman();

   eosio::name eff_permission = (permission.has_value() && permission.value() != ""_n) ? permission.value() : "active"_n;

   Approver::approvals_index approvals(_soviet, coopname.value);
   auto itr = approvals.find(exist_approval -> id);

   if (approved_document.has_value()) {
      if (!is_empty_document(itr->document)) {
         eosio::check(approved_document.value().doc_hash == itr->document.doc_hash,
                      "SOVIET_APPROVE_DOC_MISMATCH: Хэш одобряемого документа не совпадает с заявлением");
      }
      verify_document_or_fail(approved_document.value(), { chairman });
      // Ручное согласие председателя подписано ключом active; автоматическое —
      // ключом отдельного разрешения робота при включённом типе в approve_types.
      // Если председатель сам подал заявление как пайщик, на документе две его
      // подписи: первая (пайщика) — ключом active, последняя (встречная подпись
      // председателя) — ключом eff_permission.
      const signature_info* approval_sig = nullptr;
      for (const auto& sig : approved_document.value().signatures) {
         if (sig.signer == chairman) {
            if (approval_sig == nullptr || sig.id >= approval_sig->id) {
               approval_sig = &sig;
            }
         }
      }
      eosio::check(approval_sig != nullptr, "SOVIET_APPROVE_NO_CHAIRMAN_SIG: На документе нет подписи председателя");
      Automation::verify_member_signature(coopname, chairman, eff_permission, itr->type, Automation::Kind::approve,
                                          approval_sig->signed_hash, approval_sig->signature, approval_sig->public_key);
   } else {
      eosio::check(is_empty_document(itr -> document), "Пустой документ может быть принят только для пустого заявления");
      if (eff_permission != "active"_n) {
         Automation::verify_delegation(coopname, chairman, eff_permission, itr->type, Automation::Kind::approve);
      }
   }

   document2 approved_document_for_send = approved_document.has_value() ? approved_document.value() : document2();
   action(
     permission_level{_soviet, "active"_n},
     itr->callback_contract,
     itr->callback_action_approve,
     std::make_tuple(coopname, username, approval_hash, approved_document_for_send)
   ).send();

   approvals.erase(itr);
}
