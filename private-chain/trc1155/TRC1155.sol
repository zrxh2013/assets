// SPDX-License-Identifier: MIT
pragma solidity ^0.8.21;

interface IERC1155Receiver {
    function onERC1155Received(
        address operator,
        address from,
        uint256 id,
        uint256 value,
        bytes calldata data
    ) external returns (bytes4);

    function onERC1155BatchReceived(
        address operator,
        address from,
        uint256[] calldata ids,
        uint256[] calldata values,
        bytes calldata data
    ) external returns (bytes4);
}

/// @title PTAH1155
/// @notice 最小可用 TRC-1155（与 ERC-1155 接口兼容），内置三种批量能力：
///         1. safeBatchTransferFrom —— 标准：多个 id 转给同一个地址
///         2. batchTransfer          —— 扩展：多地址 × 多 id 一笔完成（空投）
///         3. mintBatch              —— 管理员批量铸造
contract PTAH1155 {
    string public name;
    string public symbol;
    string private _baseURI;
    address public owner;

    mapping(uint256 => mapping(address => uint256)) private _balances;
    mapping(uint256 => uint256) public totalSupply;
    mapping(address => mapping(address => bool)) private _operatorApprovals;

    event TransferSingle(
        address indexed operator,
        address indexed from,
        address indexed to,
        uint256 id,
        uint256 value
    );
    event TransferBatch(
        address indexed operator,
        address indexed from,
        address indexed to,
        uint256[] ids,
        uint256[] values
    );
    event ApprovalForAll(address indexed account, address indexed operator, bool approved);
    event URI(string value, uint256 indexed id);

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    constructor(string memory name_, string memory symbol_, string memory baseURI_) {
        owner = msg.sender;
        name = name_;
        symbol = symbol_;
        _baseURI = baseURI_;
    }

    // ---------------- 查询 ----------------

    function uri(uint256) public view returns (string memory) {
        return _baseURI;
    }

    function balanceOf(address account, uint256 id) public view returns (uint256) {
        require(account != address(0), "zero address");
        return _balances[id][account];
    }

    function balanceOfBatch(
        address[] calldata accounts,
        uint256[] calldata ids
    ) external view returns (uint256[] memory) {
        require(accounts.length == ids.length, "length mismatch");
        uint256[] memory batch = new uint256[](accounts.length);
        for (uint256 i; i < accounts.length; ++i) {
            batch[i] = balanceOf(accounts[i], ids[i]);
        }
        return batch;
    }

    function isApprovedForAll(address account, address operator) public view returns (bool) {
        return _operatorApprovals[account][operator];
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return
            interfaceId == 0x01ffc9a7 || // ERC-165
            interfaceId == 0xd9b67a26 || // ERC-1155
            interfaceId == 0x0e89341c;   // ERC-1155 Metadata URI
    }

    // ---------------- 授权 ----------------

    function setApprovalForAll(address operator, bool approved) external {
        require(operator != msg.sender, "self approval");
        _operatorApprovals[msg.sender][operator] = approved;
        emit ApprovalForAll(msg.sender, operator, approved);
    }

    // ---------------- 转账 ----------------

    /// @notice 单笔转账
    function safeTransferFrom(
        address from,
        address to,
        uint256 id,
        uint256 value,
        bytes calldata data
    ) external {
        require(from == msg.sender || isApprovedForAll(from, msg.sender), "not approved");
        _move(from, to, id, value);
        emit TransferSingle(msg.sender, from, to, id, value);
        _acceptSingle(msg.sender, from, to, id, value, data);
    }

    /// @notice 标准批量转账：多个 id → 同一个接收地址（一笔交易）
    function safeBatchTransferFrom(
        address from,
        address to,
        uint256[] calldata ids,
        uint256[] calldata values,
        bytes calldata data
    ) external {
        require(from == msg.sender || isApprovedForAll(from, msg.sender), "not approved");
        require(to != address(0), "to zero");
        require(ids.length == values.length, "length mismatch");
        for (uint256 i; i < ids.length; ++i) {
            _move(from, to, ids[i], values[i]);
        }
        emit TransferBatch(msg.sender, from, to, ids, values);
        _acceptBatch(msg.sender, from, to, ids, values, data);
    }

    /// @notice 扩展批量转账：多地址 × 多 id × 多数量，一笔交易完成（适合空投）
    ///         只允许转出 msg.sender 自己的余额
    function batchTransfer(
        address[] calldata to,
        uint256[] calldata ids,
        uint256[] calldata amounts
    ) external {
        require(to.length == ids.length && ids.length == amounts.length, "length mismatch");
        for (uint256 i; i < to.length; ++i) {
            _move(msg.sender, to[i], ids[i], amounts[i]);
            emit TransferSingle(msg.sender, msg.sender, to[i], ids[i], amounts[i]);
            _acceptSingle(msg.sender, msg.sender, to[i], ids[i], amounts[i], "");
        }
    }

    // ---------------- 铸造（仅管理员） ----------------

    function mint(address to, uint256 id, uint256 amount, bytes calldata data) external onlyOwner {
        _mint(to, id, amount);
        emit TransferSingle(msg.sender, address(0), to, id, amount);
        _acceptSingle(msg.sender, address(0), to, id, amount, data);
    }

    function mintBatch(
        address to,
        uint256[] calldata ids,
        uint256[] calldata amounts,
        bytes calldata data
    ) external onlyOwner {
        require(ids.length == amounts.length, "length mismatch");
        for (uint256 i; i < ids.length; ++i) {
            _mint(to, ids[i], amounts[i]);
        }
        emit TransferBatch(msg.sender, address(0), to, ids, amounts);
        _acceptBatch(msg.sender, address(0), to, ids, amounts, data);
    }

    function setURI(string calldata newURI) external onlyOwner {
        _baseURI = newURI;
        emit URI(newURI, 0);
    }

    // ---------------- 内部实现 ----------------

    function _move(address from, address to, uint256 id, uint256 value) private {
        require(to != address(0), "to zero");
        require(to != from, "same address");
        uint256 bal = _balances[id][from];
        require(bal >= value, "insufficient balance");
        unchecked {
            _balances[id][from] = bal - value;
        }
        _balances[id][to] += value;
    }

    function _mint(address to, uint256 id, uint256 amount) private {
        require(to != address(0), "to zero");
        require(id != 0, "id 0");
        _balances[id][to] += amount;
        totalSupply[id] += amount;
    }

    function _acceptSingle(
        address operator,
        address from,
        address to,
        uint256 id,
        uint256 value,
        bytes memory data
    ) private {
        if (to.code.length > 0) {
            try IERC1155Receiver(to).onERC1155Received(operator, from, id, value, data) returns (bytes4 ret) {
                require(ret == IERC1155Receiver.onERC1155Received.selector, "bad receiver");
            } catch {
                revert("receiver rejected");
            }
        }
    }

    function _acceptBatch(
        address operator,
        address from,
        address to,
        uint256[] calldata ids,
        uint256[] calldata values,
        bytes memory data
    ) private {
        if (to.code.length > 0) {
            try IERC1155Receiver(to).onERC1155BatchReceived(operator, from, ids, values, data) returns (bytes4 ret) {
                require(ret == IERC1155Receiver.onERC1155BatchReceived.selector, "bad receiver");
            } catch {
                revert("receiver rejected");
            }
        }
    }
}
