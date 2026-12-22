#pragma once

#include <eosio/asset.hpp>
#include <eosio/eosio.hpp>

/**
 * @brief Удержание НДФЛ с материальной помощи доверенному кооперативного
 * участка (requirement b6 «Экономика КУ», процесс p.brn.aid).
 *
 * Решение владельца 2026-08-13 отменяет прежний порядок «налог платит
 * получатель сам» (requirement b6 п. 9): кооператив выступает налоговым
 * агентом — удерживает налог из выплаты и сам перечисляет его в бюджет.
 *
 * Считаем от суммы заявления (брутто): заявление на 10 000 ₽ означает, что с
 * персонального кошелька списывается 10 000 ₽, получателю уходит 8 700 ₽, а
 * 1 300 ₽ остаются обязательством перед бюджетом на счёте 68. Деньги при
 * удержании с расчётного счёта не уходят — кооператив просто выплатил меньше;
 * гасится долг отдельным платежом бухгалтера (o.sov.taxpay).
 *
 * Вычеты не применяются: получатель — доверенное лицо участка, а не работник
 * кооператива, поэтому освобождение первых 4 000 ₽ материальной помощи
 * (п. 28 ст. 217 НК РФ) к нему не относится. Облагается вся сумма.
 *
 * Ставка фиксированная — 13 %. Прогрессивная шкала здесь не считается: суммы
 * материальной помощи до её порогов не дотягивают, а нарастающий итог по году
 * потребовал бы хранить историю доходов пайщика на контракте.
 */
namespace BranchNdfl {

/// Ставка налога на доходы физических лиц, процентов.
inline constexpr int64_t RATE_PERCENT = 13;

/**
 * @brief Сумма налога, удерживаемая из материальной помощи.
 *
 * Налог исчисляется в полных рублях (п. 6 ст. 52 НК РФ): сумма менее
 * 50 копеек отбрасывается, 50 копеек и более округляются до полного рубля.
 * Поэтому считаем не «13 % в минорных единицах», а долю рубля с округлением
 * к ближайшему — иначе в бюджет ушли бы копейки, которых налоговая не ждёт.
 *
 * Умножение делается до деления, чтобы не терять точность на целочисленной
 * арифметике; переполнение int64 недостижимо (13 × сумма заявления).
 *
 * @param gross сумма заявления (положительная, валюта кооператива)
 * @return сумма налога в той же валюте, кратная рублю
 */
inline eosio::asset calc_tax(const eosio::asset& gross) {
  eosio::check(gross.is_valid(), "Некорректная сумма для расчёта налога");
  eosio::check(gross.amount >= 0, "Сумма для расчёта налога не может быть отрицательной");

  // Единица «один рубль» в минорных единицах символа: 10^precision.
  int64_t rouble = 1;
  for (uint8_t i = 0; i < gross.symbol.precision(); ++i) rouble *= 10;

  const int64_t numerator   = gross.amount * RATE_PERCENT;
  const int64_t denominator = 100 * rouble;
  const int64_t roubles     = (numerator + denominator / 2) / denominator;

  return eosio::asset(roubles * rouble, gross.symbol);
}

/**
 * @brief Сумма к перечислению получателю — заявление за вычетом налога.
 *
 * Именно она уходит кассиру в исходящий платёж и списывается операцией
 * o.brn.aid; удержанное проводится парной o.brn.aidtax.
 */
inline eosio::asset calc_net(const eosio::asset& gross) {
  const eosio::asset tax = calc_tax(gross);
  eosio::check(tax.amount < gross.amount,
               "Сумма материальной помощи слишком мала: после удержания налога выплачивать нечего");
  return gross - tax;
}

/**
 * @brief Распределение удержанного налога между персональной частью (счёт 86)
 * и частью инициаторов (счёт 26) при составной материальной помощи (задача 99D-46).
 *
 * Возвращает сумму налога с персональной части (`tax_own`); остаток
 * `tax - tax_own` относится к части инициаторов. Обе части остаются в пределах
 * своих источников (`0 <= tax_own <= own_part`, `0 <= tax_inv <= invest_part`)
 * и выравниваются по целому рублю (10^precision) с запасным шагом в копейку,
 * чтобы проводки Дт 86 / Кт 68 и Дт 26 / Кт 68 не содержали дробных копеек.
 */
inline eosio::asset split_tax(const eosio::asset& gross,
                              const eosio::asset& tax,
                              const eosio::asset& own_part,
                              const eosio::asset& invest_part) {
  if (invest_part.amount == 0) return tax;
  if (own_part.amount == 0) return eosio::asset(0, gross.symbol);

  const int64_t min_own = tax.amount > invest_part.amount ? (tax.amount - invest_part.amount) : 0;
  const int64_t max_own = tax.amount < own_part.amount ? tax.amount : own_part.amount;
  const int64_t raw_own = static_cast<int64_t>(
    (static_cast<__int128>(tax.amount) * static_cast<__int128>(own_part.amount)) /
    static_cast<__int128>(gross.amount));

  auto snap_to_step = [&](int64_t step, int64_t& out) -> bool {
    if (step <= 1) return false;
    const int64_t lo = ((min_own + step - 1) / step) * step;
    const int64_t hi = (max_own / step) * step;
    if (lo > hi) return false;
    int64_t rounded = ((raw_own + step / 2) / step) * step;
    if (rounded < lo) rounded = lo;
    if (rounded > hi) rounded = hi;
    out = rounded;
    return true;
  };

  int64_t step_rub = 1;
  for (uint8_t i = 0; i < gross.symbol.precision(); ++i) step_rub *= 10;
  const int64_t step_kop = step_rub >= 100 ? (step_rub / 100) : 1;

  int64_t tax_own_units = raw_own;
  if (!snap_to_step(step_rub, tax_own_units) && !snap_to_step(step_kop, tax_own_units)) {
    if (tax_own_units < min_own) tax_own_units = min_own;
    if (tax_own_units > max_own) tax_own_units = max_own;
  }
  return eosio::asset(tax_own_units, gross.symbol);
}

} // namespace BranchNdfl
