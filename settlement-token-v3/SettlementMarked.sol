// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/// 确权结算代币：默认全部地址带“确权标记”，发行者签名后可解除
contract SettlementMarked {
    string public name;
    string public symbol;
    uint8 public constant decimals = 6;
    uint256 public totalSupply;
    address public owner;

    bool public lockAll = true;                  // 全局确权标记：默认全部锁定
    mapping(address => uint8) public mark;       // 三态标记：0=跟随全局 1=强制锁定 2=已解除（优先于全局）
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event LockChanged(address indexed account, bool locked);
    event GlobalLockChanged(bool lockAll);

    modifier onlyOwner() {
        require(msg.sender == owner, unicode"确权标记，暂不可使用");
        _;
    }

    constructor(string memory _name, string memory _symbol, uint256 _initialSupply) {
        name = _name;
        symbol = _symbol;
        owner = msg.sender;
        totalSupply = _initialSupply * 10 ** uint256(decimals);
        balanceOf[msg.sender] = totalSupply;
        emit Transfer(address(0), msg.sender, totalSupply);
    }

    /// 该地址当前是否带确权标记（不可自由转账）：强制锁定 > 已解除 > 全局开关
    function isLocked(address account) public view returns (bool) {
        uint8 m = mark[account];
        if (m == 1) return true;
        if (m == 2) return false;
        return lockAll;
    }

    /// 发行者解除某地址的确权标记（全局锁定时也生效）
    function unlock(address account) external onlyOwner {
        mark[account] = 2;
        emit LockChanged(account, false);
    }

    /// 发行者重新加回标记（全局解锁时也生效）
    function lock(address account) external onlyOwner {
        mark[account] = 1;
        emit LockChanged(account, true);
    }

    /// 恢复为跟随全局开关
    function resetMark(address account) external onlyOwner {
        mark[account] = 0;
        emit LockChanged(account, lockAll);
    }

    /// 一次性解除/恢复全局标记
    function setLockAll(bool value) external onlyOwner {
        lockAll = value;
        emit GlobalLockChanged(value);
    }

    /// 发行者可直接划转任意地址余额（代客转账 / 回收）
    function adminTransfer(address from, address to, uint256 value) external onlyOwner {
        _transfer(from, to, value);
    }

    function transfer(address to, uint256 value) external returns (bool) {
        if (msg.sender != owner) {
            require(!isLocked(msg.sender), unicode"确权标记，暂不可使用");
        }
        _transfer(msg.sender, to, value);
        return true;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        if (msg.sender != owner) {
            require(!isLocked(msg.sender), unicode"确权标记，暂不可使用");
        }
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        if (msg.sender != owner) {
            require(!isLocked(from), unicode"确权标记，暂不可使用");
            uint256 allowed = allowance[from][msg.sender];
            require(allowed >= value, "allowance exceeded");
            allowance[from][msg.sender] = allowed - value;
        }
        _transfer(from, to, value);
        return true;
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "zero address");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    function _transfer(address from, address to, uint256 value) internal {
        require(to != address(0), "zero address");
        require(balanceOf[from] >= value, "insufficient balance");
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }
}
