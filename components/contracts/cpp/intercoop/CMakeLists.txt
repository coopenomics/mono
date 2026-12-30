cmake_minimum_required(VERSION 3.5)

# Проект
project(intercoop)

find_package(cdt)

# Добавление контракта
add_contract(intercoop intercoop intercoop.cpp)
if(IS_TESTNET)
    target_compile_definitions(intercoop PUBLIC IS_TESTNET=1)
else()
    # Не определяем IS_TESTNET для продакшн режима
endif()
