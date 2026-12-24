# Склад участка

Склад — это всё имущество, принятое на кооперативный участок и ещё не выданное заказчикам. На столе ПВЗ с ним работают и оператор, и председатель КУ: маркируют позиции этикетками, а при включённом адресном хранении — раскладывают их по ячейкам координатной сетки.

![Склад моего кооперативного участка](/assets/new/marketplace/operator/warehouse/01-operator-warehouse.png)

Раздел «Склад моего КУ»: фильтры по коду участка, состоянию наклейки и заказчику; таблица заполняется по запросу.

## Маркировка имущества

Чтобы при выдаче не искать позицию вручную, принятое имущество маркируется этикетками с кодами.

![Раскладка и маркировка: позиции без этикеток](/assets/new/marketplace/operator/inventory-label/01-warehouse-unlabeled.png)

Принятое имущество показано с количеством и заказчиком. Пометка «Без этикетки» означает, что позицию ещё не привязали к коду — при выдаче её придётся искать вручную.

![Печать листа этикеток](/assets/new/marketplace/operator/inventory-label/02-print-dialog.png)

Оператор указывает количество этикеток, распечатывает лист, разрезает его и наклеивает этикетки на имущество. Коды этикеток выдаёт система — произвольный номер сканер не примет.

![Привязка этикетки к позиции](/assets/new/marketplace/operator/inventory-label/03-bind-dialog.png)

Наклеенную этикетку оператор считывает камерой либо вводит её номер вручную. Код привязывается сразу — отдельной кнопки подтверждения нет.

![Этикетка привязана: пометка «Без этикетки» снята](/assets/new/marketplace/operator/inventory-label/04-label-bound.png)

Этикетка привязана к позиции: при выдаче позиция находится по номеру за секунду.

## Адресное хранение: координатная сетка

Адресное хранение — включаемая опция кооператива. Когда она включена, склад участка описывается координатной сеткой: по горизонтали — секции, по вертикали — ярусы, на их пересечении — ячейки с адресами.

![Раскладка и маркировка: слева поступившее, справа место под координатную сетку](/assets/new/marketplace/operator/warehouse-cells/01-labeling-overview.png)

Слева — поступившее имущество с этикетками, справа — место под координатную сетку склада, внизу — боксы без адреса. Пока сетка не заведена, имущество просто числится на складе; кнопка «Завести стартовую сетку» создаёт три секции по три яруса.

![Координатная сетка склада: секции, ярусы, адреса ячеек](/assets/new/marketplace/operator/warehouse-cells/02-grid.png)

Секции идут по горизонтали (A, B, C), ярусы по вертикали (1, 2, 3); адрес ячейки складывается из них — например, A-01. Сетка достраивается по мере роста склада: плюсы по краям добавляют новые секции и ярусы.

![Позиция перенесена на ячейку перетаскиванием](/assets/new/marketplace/operator/warehouse-cells/03-placed-in-cell.png)

Позиция переносится на ячейку перетаскиванием — и имущество получает адрес. Класть позицию можно и в бокс, стоящий на ячейке: тогда при перевозке она поедет вместе с тарой. Снятие позиции с места возвращает её обратно в «Поступило».

## Разработчикам

Склад участка: маркировка, адресное хранение, боксы и ячейки.

{{ app_operation("marketplace", "marketplaceListInventory", "Позиции склада") }}

{{ app_operation("marketplace", "marketplaceInventoryMovements", "Движения имущества") }}

{{ app_operation("marketplace", "marketplaceListStorageCells", "Ячейки хранения") }}

{{ app_operation("marketplace", "marketplaceCreateStorageCell", "Создать ячейку") }}

{{ app_operation("marketplace", "marketplaceCreateStorageGrid", "Создать сетку ячеек") }}

{{ app_operation("marketplace", "marketplaceUpdateStorageCell", "Изменить ячейку") }}

{{ app_operation("marketplace", "marketplaceRenameStorageSection", "Переименовать секцию") }}

{{ app_operation("marketplace", "marketplaceRetireStorageCells", "Вывести ячейки из оборота") }}

{{ app_operation("marketplace", "marketplaceAssignInventoryPlacement", "Разместить позицию в ячейке или боксе") }}

{{ app_operation("marketplace", "marketplaceSplitInventory", "Разложить позицию по нескольким местам") }}

{{ app_operation("marketplace", "marketplaceGenerateInventoryLabel", "Сгенерировать этикетку позиции") }}

{{ app_operation("marketplace", "marketplaceBindInventoryBarcode", "Привязать штрих-код") }}

{{ app_operation("marketplace", "marketplaceClearInventoryLabel", "Снять штрих-код") }}

{{ app_operation("marketplace", "marketplaceListContainers", "Боксы участка") }}

{{ app_operation("marketplace", "marketplaceListContainerTypes", "Типы боксов") }}
