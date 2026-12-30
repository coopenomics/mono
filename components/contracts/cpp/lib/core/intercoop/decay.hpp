#pragma once

#include <cstdint>

namespace Intercoop {

/// Период полураспада веса клиринга W_clear по умолчанию: 90 суток (7 776 000 с).
inline constexpr uint64_t DEFAULT_HALF_LIFE_SEC = 90ULL * 86400ULL;

/// Таблица точных значений 2^(-k/16) в формате fixed-point Q32 (2^32 = 1.0).
/// Вычислены с точностью 60 знаков, округлены к ближайшему целому.
inline constexpr uint64_t POW2_NEG_SIXTEENTH_Q32[16] = {
  4294967296ULL, // k=0:  2^(-0/16)
  4112874773ULL, // k=1:  2^(-1/16)
  3938502376ULL, // k=2:  2^(-2/16)
  3771522796ULL, // k=3:  2^(-3/16)
  3611622603ULL, // k=4:  2^(-4/16)
  3458501653ULL, // k=5:  2^(-5/16)
  3311872529ULL, // k=6:  2^(-6/16)
  3171459999ULL, // k=7:  2^(-7/16)
  3037000500ULL, // k=8:  2^(-8/16)
  2908241642ULL, // k=9:  2^(-9/16)
  2784941738ULL, // k=10: 2^(-10/16)
  2666869345ULL, // k=11: 2^(-11/16)
  2553802834ULL, // k=12: 2^(-12/16)
  2445529972ULL, // k=13: 2^(-13/16)
  2341847524ULL, // k=14: 2^(-14/16)
  2242560872ULL, // k=15: 2^(-15/16)
};

/// ln(2) в формате fixed-point Q60 (floor(ln(2) * 2^60 + 0.5)).
inline constexpr uint64_t LN2_Q60 = 799144290325165979ULL;

/**
 * @brief Вычисляет множитель 2^(-f) в формате Q32 для дробной части периода
 * полураспада f = f_q32 / 2^32, где f_q32 ∈ [0, 2^32).
 *
 * Чистая целочисленная арифметика (uint64_t / __uint128_t), без float/double:
 *  - старшие 4 бита k = f_q32 >> 28 выбирают опорное значение 2^(-k/16) из таблицы;
 *  - остаток r ∈ [0, 1/16) переводится в x = r * ln(2) < 0.04332 и считается
 *    рядом Тейлора e^(-x) до 6-го порядка в Q60 (погрешность < 1 ULP в Q32).
 */
inline constexpr uint64_t pow2_neg_frac_q32(uint64_t f_q32) {
  using u128 = unsigned __int128;

  const uint64_t k = (f_q32 >> 28) & 0x0FULL;
  const uint64_t r_q32 = f_q32 & 0x0FFFFFFFULL;
  const uint64_t base_q32 = POW2_NEG_SIXTEENTH_Q32[k];

  if (r_q32 == 0) {
    return base_q32;
  }

  const uint64_t x_q60 = static_cast<uint64_t>((static_cast<u128>(r_q32) * LN2_Q60) >> 32);

  // e^(-x) = 1 - x + x^2/2! - x^3/3! + x^4/4! - x^5/5! + x^6/6!
  const uint64_t t1 = x_q60;
  const uint64_t t2 = static_cast<uint64_t>((static_cast<u128>(t1) * x_q60) >> 60) / 2ULL;
  const uint64_t t3 = static_cast<uint64_t>((static_cast<u128>(t2) * x_q60) >> 60) / 3ULL;
  const uint64_t t4 = static_cast<uint64_t>((static_cast<u128>(t3) * x_q60) >> 60) / 4ULL;
  const uint64_t t5 = static_cast<uint64_t>((static_cast<u128>(t4) * x_q60) >> 60) / 5ULL;
  const uint64_t t6 = static_cast<uint64_t>((static_cast<u128>(t5) * x_q60) >> 60) / 6ULL;

  const uint64_t fine_q60 = (1ULL << 60) - t1 + t2 - t3 + t4 - t5 + t6;
  const uint64_t fine_q32 = (fine_q60 + (1ULL << 27)) >> 28;

  return static_cast<uint64_t>((static_cast<u128>(base_q32) * fine_q32 + (1ULL << 31)) >> 32);
}

/**
 * @brief Детерминированное целочисленное экспоненциальное затухание
 *        V' = floor(value * 2^(-dt_sec / half_life_sec)) в fixed-point Q32.
 *
 * Гарантирует побитовую идентичность в WASM, x86_64 и ARM64; не использует
 * числа с плавающей точкой; монотонно не возрастает по dt_sec.
 */
inline constexpr uint64_t decay_apply(uint64_t value,
                                      uint64_t dt_sec,
                                      uint64_t half_life_sec = DEFAULT_HALF_LIFE_SEC) {
  using u128 = unsigned __int128;

  if (value == 0 || dt_sec == 0 || half_life_sec == 0) {
    return value;
  }

  const uint64_t full_periods = dt_sec / half_life_sec;
  if (full_periods >= 64ULL) {
    return 0ULL;
  }

  const uint64_t rem_sec = dt_sec % half_life_sec;
  if (rem_sec == 0) {
    return value >> full_periods;
  }

  const uint64_t f_q32 = static_cast<uint64_t>((static_cast<u128>(rem_sec) << 32) / half_life_sec);
  const uint64_t factor_q32 = pow2_neg_frac_q32(f_q32);
  const u128 scaled = (static_cast<u128>(value) * factor_q32) >> 32;

  return static_cast<uint64_t>(scaled >> full_periods);
}

// Compile-time sanity checks на ключевых точках затухания.
static_assert(decay_apply(1000000ULL, 0ULL) == 1000000ULL, "decay_apply(dt=0) must be identity");
static_assert(decay_apply(1000000ULL, DEFAULT_HALF_LIFE_SEC) == 500000ULL, "decay_apply(dt=T_1/2) must halve");
static_assert(decay_apply(1000000ULL, 2ULL * DEFAULT_HALF_LIFE_SEC) == 250000ULL, "decay_apply(dt=2*T_1/2) must quarter");
static_assert(decay_apply(1000000ULL, 64ULL * DEFAULT_HALF_LIFE_SEC) == 0ULL, "decay_apply(dt>=64*T_1/2) must be 0");

} // namespace Intercoop
