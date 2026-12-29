import { AccountDomainService } from './account-domain.service';
import config from '~/config/config';

/**
 * Регрессия FF5-3: `getPrivateAccount` и `getDisplayName` не должны вызывать
 * блокчейн-RPC (`getUserAccount`, `getBlockchainAccount`, `getParticipantAccount`)
 * для пайщиков и кооператива — иначе сборка повестки делает сотни лишних
 * HTTP-запросов к ноде цепи.
 */
describe('AccountDomainService — getPrivateAccount и getDisplayName без лишних RPC', () => {
  const accountBlockchainPort = {
    getUserAccount: jest.fn(),
    getBlockchainAccount: jest.fn(),
    getParticipantAccount: jest.fn(),
    getCooperatorAccount: jest.fn(),
    addParticipantAccount: jest.fn(),
  };
  const branchBlockchainPort = { getBranch: jest.fn() };
  const organizationRepository = { findByUsername: jest.fn() };
  const individualRepository = { findByUsername: jest.fn() };
  const entrepreneurRepository = { findByUsername: jest.fn() };
  const generatorPort = {};
  const userRepository = { findByUsername: jest.fn() };
  const userDomainService = {};

  const service = new AccountDomainService(
    accountBlockchainPort as any,
    branchBlockchainPort as any,
    organizationRepository as any,
    individualRepository as any,
    entrepreneurRepository as any,
    generatorPort as any,
    userRepository as any,
    userDomainService as any
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('getPrivateAccount и getDisplayName для физлица не обращаются к блокчейн-ноде', async () => {
    userRepository.findByUsername.mockResolvedValue({
      username: 'ivanov',
      type: 'individual',
      status: 'registered',
      is_registered: true,
      has_account: true,
    });
    individualRepository.findByUsername.mockResolvedValue({
      username: 'ivanov',
      first_name: 'Иван',
      last_name: 'Иванов',
      middle_name: 'Иванович',
    });

    const priv = await service.getPrivateAccount('ivanov');
    const name = await service.getDisplayName('ivanov');

    expect(priv).toMatchObject({ first_name: 'Иван', last_name: 'Иванов' });
    expect(name).toBe('Иванов Иван Иванович');
    expect(accountBlockchainPort.getUserAccount).not.toHaveBeenCalled();
    expect(accountBlockchainPort.getBlockchainAccount).not.toHaveBeenCalled();
    expect(accountBlockchainPort.getParticipantAccount).not.toHaveBeenCalled();
    expect(branchBlockchainPort.getBranch).not.toHaveBeenCalled();
  });

  it('getPrivateAccount для кооператива читает только organizationRepository без RPC', async () => {
    organizationRepository.findByUsername.mockResolvedValue({
      username: config.coopname,
      short_name: 'ПК ВОСХОД',
    });

    const priv = await service.getPrivateAccount(config.coopname);
    const name = await service.getDisplayName(config.coopname);

    expect(priv).toMatchObject({ short_name: 'ПК ВОСХОД' });
    expect(name).toBe('ПК ВОСХОД');
    expect(accountBlockchainPort.getUserAccount).not.toHaveBeenCalled();
    expect(accountBlockchainPort.getBlockchainAccount).not.toHaveBeenCalled();
    expect(accountBlockchainPort.getParticipantAccount).not.toHaveBeenCalled();
    expect(userRepository.findByUsername).not.toHaveBeenCalled();
  });

  it('getPrivateAccount для КУ (branch) делает только getBranch и читает organizationRepository', async () => {
    userRepository.findByUsername.mockResolvedValue(null);
    branchBlockchainPort.getBranch.mockResolvedValue({ braname: 'branch1' });
    organizationRepository.findByUsername.mockResolvedValue({
      username: 'branch1',
      short_name: 'КУ Северный',
    });

    const priv = await service.getPrivateAccount('branch1');
    const name = await service.getDisplayName('branch1');

    expect(priv).toMatchObject({ short_name: 'КУ Северный' });
    expect(name).toBe('КУ Северный');
    expect(branchBlockchainPort.getBranch).toHaveBeenCalledWith(config.coopname, 'branch1');
    expect(accountBlockchainPort.getUserAccount).not.toHaveBeenCalled();
    expect(accountBlockchainPort.getBlockchainAccount).not.toHaveBeenCalled();
    expect(accountBlockchainPort.getParticipantAccount).not.toHaveBeenCalled();
  });

  it('getPrivateAccount возвращает null, а getDisplayName кидает ACCOUNT_PRIVATE_DATA_NOT_FOUND для неизвестного аккаунта', async () => {
    userRepository.findByUsername.mockResolvedValue(null);
    branchBlockchainPort.getBranch.mockResolvedValue(null);

    await expect(service.getPrivateAccount('ghost')).resolves.toBeNull();
    await expect(service.getDisplayName('ghost')).rejects.toThrow();
    expect(accountBlockchainPort.getUserAccount).not.toHaveBeenCalled();
  });
});
