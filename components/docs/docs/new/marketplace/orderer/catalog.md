# Каталог

Каталог — витрина вашего кооператива: здесь собраны предложения, которые публикуют поставщики-пайщики. Цены в каталоге показаны уже с обеспечительной частью паевого взноса — то, что вы видите, то и заплатите, ничего сверху не добавится. Сверху страницы — фильтры-чипы по категориям, чтобы быстро сузить список, а в шапке выбран ваш пункт выдачи.

![Каталог витрины с карточкой предложения](/assets/new/marketplace/orderer/catalog/01-catalog-with-offer.png)

Так выглядит каталог. Сверху — выбранный пункт выдачи; его можно сменить прямо здесь. Каталог показывает имущество, которое поставщики готовы доставить именно на ваш участок: не все возят на все участки, поэтому на другом участке ассортимент может быть другим. Карточка предложения показывает категорию, цену для заказчика, доступный остаток и поставщика. Кнопка «В корзину» начинает оформление заказа.

![Карточка предложения](/assets/new/marketplace/orderer/catalog/02-offer-detail.png)

По клику на карточку открывается подробная страница предложения: фотографии, полное описание, цена за единицу с учётом обеспечительной части паевого взноса, поставщик и условия поставки на выбранный пункт выдачи.

![Диалог выбора количества](/assets/new/marketplace/orderer/catalog/03-quantity-dialog.png)

Кнопка «В корзину» открывает выбор количества. Количество указывается в единицах товара — килограммах, литрах или штуках, — а итоговая сумма пересчитывается сразу, пока вы меняете число. Кнопка «Добавить» кладёт позицию в корзину.

## Разработчикам

Каталог читает опубликованные предложения и кладёт товар в корзину.

{{ app_operation("marketplace", "marketplaceListCatalog", "Список предложений каталога") }}

{{ app_operation("marketplace", "marketplaceGetOffer", "Карточка предложения") }}

{{ app_operation("marketplace", "marketplaceListCategories", "Категории кооператива") }}

{{ app_operation("marketplace", "marketplaceListAvailableCategories", "Доступные категории") }}

{{ app_operation("marketplace", "marketplaceCategoryOfferCounts", "Число предложений по категориям") }}

{{ app_operation("marketplace", "marketplaceReviewSummary", "Сводная оценка предложения") }}

{{ app_operation("marketplace", "marketplaceListReviews", "Отзывы о предложении") }}

{{ app_operation("marketplace", "marketplaceGetCart", "Корзина") }}

{{ app_operation("marketplace", "marketplaceAddToCart", "Добавить товар в корзину") }}

{{ app_operation("marketplace", "marketplaceUpdateCartItem", "Изменить количество в корзине") }}

{{ app_operation("marketplace", "marketplaceRemoveFromCart", "Убрать позицию из корзины") }}

{{ app_operation("marketplace", "marketplaceSetCartDeliveryPoint", "Сменить пункт выдачи") }}
